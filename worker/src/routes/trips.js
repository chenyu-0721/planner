import { Hono } from 'hono';
import {
  and, eq, asc, inArray, count, or, lt, gt, isNull, isNotNull, max, sum,
} from 'drizzle-orm';
import {
  trips, tripMembers, tripStops, users, stopCategories, tripBookings, tripChecklist,
} from '../db/schema.js';
import { HttpError } from '../lib/errors.js';
import {
  getDb, safeUser, toId, nowIso, runBatch, alias,
} from '../lib/helpers.js';
import { requireAuth } from '../lib/auth.js';
import { listCategories, categoryJson } from './stopCategories.js';
import {
  LIMITS, STOP_CATEGORIES, MAX_TRIP_DAYS, TRAVEL_MODES, DEFAULT_TRAVEL_MODES, LANE_PHASES, requireText, optionalText,
  BOOKING_KINDS, CHECKLIST_SECTIONS, MAX_BOOKINGS, MAX_CHECKLIST, CURRENCY_RE,
} from '../lib/limits.js';

const router = new Hono();
router.use('*', requireAuth);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const canManage = (user, trip) => user.role === 'admin' || trip.ownerId === user.id;
const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

function checkDateRange(startDate, endDate) {
  if (!DATE_RE.test(startDate || '') || !DATE_RE.test(endDate || '')) throw new HttpError(400, '請設定開始與結束日期');
  const days = dayDiff(startDate, endDate);
  if (days < 0) throw new HttpError(400, '結束日期不可早於開始日期');
  if (days + 1 > MAX_TRIP_DAYS) throw new HttpError(400, `行程最多 ${MAX_TRIP_DAYS} 天`);
}

// 行程與成員資格用一個 JOIN 查詢取得
const tripAccessQuery = (db, tripId, userId) => db
  .select({ trip: trips, memberId: alias(tripMembers.id, 'member_id') })
  .from(trips)
  .leftJoin(tripMembers, and(eq(tripMembers.tripId, trips.id), eq(tripMembers.userId, userId)))
  .where(eq(trips.id, tripId));

function checkTripAccess(user, row) {
  if (!row) throw new HttpError(404, '找不到行程');
  if (user.role !== 'admin' && !row.memberId) throw new HttpError(403, '你不是此行程的成員');
  return row.trip;
}

async function assertTripAccess(c, tripId) {
  const user = c.get('user');
  const [row] = await tripAccessQuery(getDb(c), toId(tripId), user.id);
  return checkTripAccess(user, row);
}

// 金額：空值或 0 ~ 10 億
function moneyOrNull(value, label) {
  const v = value === '' || value == null ? null : Number(value);
  if (v != null && (!Number.isFinite(v) || v < 0 || v > 1e9)) throw new HttpError(400, `${label}不正確`);
  return v;
}

// 幣別：空值（跟隨行程）或 ISO 4217 代碼
function currencyOrNull(value) {
  if (value == null || value === '') return null;
  const v = String(value).trim().toUpperCase();
  if (!CURRENCY_RE.test(v)) throw new HttpError(400, '幣別不正確');
  return v;
}

// 分頭路線的成員必須是行程成員，且地點要有日期
async function checkLane(db, trip, fields, existing) {
  if (!fields.memberId) return;
  const date = fields.date !== undefined ? fields.date : existing?.date;
  if (!date) throw new HttpError(400, '分頭路線的地點必須排在某一天');
  const member = await db.select({ id: tripMembers.id }).from(tripMembers)
    .where(and(eq(tripMembers.tripId, trip.id), eq(tripMembers.userId, fields.memberId))).get();
  if (!member) throw new HttpError(400, '這位使用者不是行程成員');
  fields.isBackup = false;
}

// 選了自訂圖標時，歸類（category）跟著該圖標
async function applyCustomCategory(db, fields) {
  if (!fields.customCategoryId) return;
  const cat = await db.select({ base: stopCategories.baseCategory }).from(stopCategories)
    .where(eq(stopCategories.id, fields.customCategoryId)).get();
  if (!cat) throw new HttpError(400, '找不到這個自訂圖標，可能已被刪除');
  fields.category = cat.base;
}

// 地點欄位驗證（create 時 partial = false）
function stopFields(trip, b, partial) {
  const patch = {};
  const has = (k) => b[k] !== undefined;
  if (!partial || has('title')) patch.title = requireText(b.title, LIMITS.stopTitle, '地點名稱');
  if (!partial || has('lat') || has('lng')) {
    const lat = Number(b.lat);
    const lng = Number(b.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new HttpError(400, '座標不正確');
    }
    patch.lat = lat;
    patch.lng = lng;
  }
  if (!partial || has('category')) patch.category = STOP_CATEGORIES.includes(b.category) ? b.category : 'sight';
  if (has('date')) {
    if (b.date && (!DATE_RE.test(b.date) || b.date < trip.startDate || b.date > trip.endDate)) {
      throw new HttpError(400, '日期必須在行程期間內');
    }
    patch.date = b.date || null;
  }
  for (const key of ['startTime', 'endTime']) {
    if (has(key)) {
      if (b[key] && !TIME_RE.test(b[key])) throw new HttpError(400, '時間格式不正確');
      patch[key] = b[key] || null;
    }
  }
  if (has('address')) patch.address = optionalText(b.address, LIMITS.stopAddress, '地址') || null;
  if (has('notes')) patch.notes = optionalText(b.notes, LIMITS.stopNotes, '備註') || null;
  if (has('cost')) patch.cost = moneyOrNull(b.cost, '花費');
  if (has('arriveCost')) patch.arriveCost = moneyOrNull(b.arriveCost, '交通費');
  if (has('currency')) patch.currency = currencyOrNull(b.currency);
  if (has('customCategoryId')) patch.customCategoryId = b.customCategoryId == null ? null : toId(b.customCategoryId);
  if (has('arriveMode')) {
    if (b.arriveMode && !TRAVEL_MODES.includes(b.arriveMode)) throw new HttpError(400, '交通方式不正確');
    patch.arriveMode = b.arriveMode || null;
  }
  if (has('sortOrder')) patch.sortOrder = Number(b.sortOrder) || 0;
  if (has('isBackup')) patch.isBackup = !!b.isBackup;
  // 分頭路線：成員與階段必須一起設定或一起清除
  if (has('memberId') || has('phase')) {
    const memberId = b.memberId == null ? null : toId(b.memberId);
    const phase = b.phase || null;
    if ((memberId == null) !== (phase == null) || (phase && !LANE_PHASES.includes(phase))) throw new HttpError(400, '分頭路線設定不正確');
    patch.memberId = memberId;
    patch.phase = phase;
  }
  // 分頭路線的地點一定在某一天、不是備選；移到備選或拿掉日期時改回一般地點
  if ((patch.date === null || patch.isBackup) && !patch.memberId) {
    patch.memberId = null;
    patch.phase = null;
  }
  return patch;
}

const tripJson = (t) => ({
  id: t.id,
  name: t.name,
  description: t.description,
  startDate: t.startDate,
  endDate: t.endDate,
  color: t.color,
  travelMode: t.routeMode,
  budget: t.budget,
  currency: t.currency,
  ownerId: t.ownerId,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

const stopJson = ({ createdAt, updatedAt, ...s }) => s;
const rowJson = ({ createdAt, updatedAt, ...r }) => r;

// 我的行程
router.get('/', async (c) => {
  const db = getDb(c);
  const user = c.get('user');
  const myTripIds = db.select({ id: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, user.id));
  const { rows, stopStats, memberStats } = await runBatch(db, {
    rows: db.select({ trip: trips, role: tripMembers.role, lastViewedAt: tripMembers.lastViewedAt })
      .from(tripMembers).innerJoin(trips, eq(trips.id, tripMembers.tripId))
      .where(eq(tripMembers.userId, user.id)).orderBy(asc(trips.startDate)),
    stopStats: db.select({ tripId: tripStops.tripId, cnt: count() }).from(tripStops)
      .where(inArray(tripStops.tripId, myTripIds)).groupBy(tripStops.tripId),
    memberStats: db.select({ tripId: tripMembers.tripId, cnt: count() }).from(tripMembers)
      .where(inArray(tripMembers.tripId, myTripIds)).groupBy(tripMembers.tripId),
  });
  const stopMap = new Map(stopStats.map((s) => [s.tripId, Number(s.cnt)]));
  const memberMap = new Map(memberStats.map((s) => [s.tripId, Number(s.cnt)]));
  return c.json(rows.map(({ trip, role, lastViewedAt }) => ({
    ...tripJson(trip),
    role,
    lastViewedAt,
    stopCount: stopMap.get(trip.id) || 0,
    memberCount: memberMap.get(trip.id) || 0,
  })));
});

router.post('/', async (c) => {
  const b = await c.req.json();
  checkDateRange(b.startDate, b.endDate);
  const db = getDb(c);
  const user = c.get('user');
  const trip = await db.insert(trips).values({
    name: requireText(b.name, LIMITS.tripName, '行程名稱'),
    description: optionalText(b.description, LIMITS.tripDescription, '行程描述') || null,
    startDate: b.startDate,
    endDate: b.endDate,
    color: Number.isInteger(b.color) && b.color >= 0 && b.color < 12 ? b.color : Math.floor(Math.random() * 12),
    currency: currencyOrNull(b.currency) || 'TWD',
    ownerId: user.id,
  }).returning().get();
  await db.insert(tripMembers).values({
    tripId: trip.id, userId: user.id, role: 'owner', lastViewedAt: nowIso(),
  });
  return c.json(tripJson(trip), 201);
});

// 行程完整資料（成員、地點）：權限與資料一次送出
router.get('/:id', async (c) => {
  const tripId = toId(c.req.param('id'));
  const db = getDb(c);
  const user = c.get('user');
  const r = await runBatch(db, {
    access: tripAccessQuery(db, tripId, user.id),
    members: db.select({ user: users, tripRole: alias(tripMembers.role, 'trip_role') }).from(tripMembers)
      .innerJoin(users, eq(users.id, tripMembers.userId))
      .where(eq(tripMembers.tripId, tripId)).orderBy(asc(tripMembers.id)),
    stops: db.select().from(tripStops).where(eq(tripStops.tripId, tripId))
      .orderBy(asc(tripStops.date), asc(tripStops.sortOrder), asc(tripStops.id)),
    categories: listCategories(db),
    bookings: db.select().from(tripBookings).where(eq(tripBookings.tripId, tripId))
      .orderBy(asc(tripBookings.startAt), asc(tripBookings.id)),
    checklist: db.select().from(tripChecklist).where(eq(tripChecklist.tripId, tripId))
      .orderBy(asc(tripChecklist.sortOrder), asc(tripChecklist.id)),
    touch: db.update(tripMembers).set({ lastViewedAt: nowIso() })
      .where(and(eq(tripMembers.tripId, tripId), eq(tripMembers.userId, user.id))),
  });
  const [access] = r.access;
  const trip = checkTripAccess(user, access);
  return c.json({
    trip: { ...tripJson(trip), isMember: !!access.memberId, canManage: canManage(user, trip) },
    members: r.members.map((m) => ({ ...safeUser(m.user), tripRole: m.tripRole })),
    stops: r.stops.map(stopJson),
    categories: r.categories.map(categoryJson),
    bookings: r.bookings.map(rowJson),
    checklist: r.checklist.map(rowJson),
  });
});

// 行程的版本碼：前端定時查詢，有變動（其他成員新增 / 修改 / 刪除）才重新載入完整資料
// 只回傳幾個彙總數字，D1 讀取量很小
router.get('/:id/version', async (c) => {
  const tripId = toId(c.req.param('id'));
  const db = getDb(c);
  const user = c.get('user');
  const r = await runBatch(db, {
    access: tripAccessQuery(db, tripId, user.id),
    stops: db.select({ n: count(), ids: sum(tripStops.id), at: max(tripStops.updatedAt) }).from(tripStops).where(eq(tripStops.tripId, tripId)),
    members: db.select({ n: count(), ids: sum(tripMembers.userId) }).from(tripMembers).where(eq(tripMembers.tripId, tripId)),
    categories: db.select({ n: count(), at: max(stopCategories.updatedAt) }).from(stopCategories),
    users: db.select({ at: max(users.updatedAt) }).from(tripMembers).innerJoin(users, eq(users.id, tripMembers.userId))
      .where(eq(tripMembers.tripId, tripId)),
    bookings: db.select({ n: count(), ids: sum(tripBookings.id), at: max(tripBookings.updatedAt) }).from(tripBookings).where(eq(tripBookings.tripId, tripId)),
    checklist: db.select({ n: count(), ids: sum(tripChecklist.id), at: max(tripChecklist.updatedAt) }).from(tripChecklist).where(eq(tripChecklist.tripId, tripId)),
  });
  const [access] = r.access;
  const trip = checkTripAccess(user, access);
  const [st] = r.stops;
  const [mb] = r.members;
  const [ct] = r.categories;
  const [us] = r.users;
  const [bk] = r.bookings;
  const [cl] = r.checklist;
  return c.json({ v: [trip.updatedAt, st.n, st.ids, st.at, mb.n, mb.ids, ct.n, ct.at, us.at, bk.n, bk.ids, bk.at, cl.n, cl.ids, cl.at].join('|') });
});

router.put('/:id', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const b = await c.req.json();
  const db = getDb(c);
  const patch = {};
  if (b.name !== undefined) patch.name = requireText(b.name, LIMITS.tripName, '行程名稱');
  if (b.description !== undefined) patch.description = optionalText(b.description, LIMITS.tripDescription, '行程描述') || null;
  if (b.color !== undefined) patch.color = Math.min(255, Math.max(0, Number(b.color) || 0));
  if (b.travelMode !== undefined) {
    if (!DEFAULT_TRAVEL_MODES.includes(b.travelMode)) throw new HttpError(400, '交通方式不正確');
    patch.routeMode = b.travelMode;
  }
  if (b.budget !== undefined) patch.budget = moneyOrNull(b.budget, '預算');
  if (b.currency !== undefined) patch.currency = currencyOrNull(b.currency) || 'TWD';
  if (b.startDate !== undefined || b.endDate !== undefined) {
    patch.startDate = b.startDate ?? trip.startDate;
    patch.endDate = b.endDate ?? trip.endDate;
    checkDateRange(patch.startDate, patch.endDate);
  }
  if (!Object.keys(patch).length) return c.json(tripJson(trip));

  const statements = [db.update(trips).set(patch).where(eq(trips.id, trip.id)).returning()];
  // 縮短日期後，超出範圍的地點移到「未排入日期」
  if (patch.startDate) {
    // 分頭路線的地點也改回一般備選
    statements.push(db.update(tripStops).set({ date: null, memberId: null, phase: null }).where(and(
      eq(tripStops.tripId, trip.id),
      isNotNull(tripStops.date),
      or(lt(tripStops.date, patch.startDate), gt(tripStops.date, patch.endDate)),
    )));
  }
  const [[updated]] = await db.batch(statements);
  return c.json(tripJson(updated));
});

router.delete('/:id', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  if (!canManage(c.get('user'), trip)) throw new HttpError(403, '只有行程擁有者可以刪除行程');
  await getDb(c).delete(trips).where(eq(trips.id, trip.id));
  return c.json({ ok: true });
});

/* ---- 成員 ---- */
router.post('/:id/members', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const { userId } = await c.req.json();
  const db = getDb(c);
  const user = await db.select().from(users).where(eq(users.id, toId(userId))).get();
  if (!user || !user.isActive) throw new HttpError(404, '找不到使用者');
  await db.insert(tripMembers).values({ tripId: trip.id, userId: user.id, role: 'member' }).onConflictDoNothing();
  const member = await db.select().from(tripMembers)
    .where(and(eq(tripMembers.tripId, trip.id), eq(tripMembers.userId, user.id))).get();
  return c.json({ ...safeUser(user), tripRole: member.role }, 201);
});

router.delete('/:id/members/:userId', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const userId = toId(c.req.param('userId'));
  if (userId !== c.get('user').id && !canManage(c.get('user'), trip)) throw new HttpError(403, '沒有權限移除成員');
  if (userId === trip.ownerId) throw new HttpError(400, '無法移除行程擁有者');
  const db = getDb(c);
  // 這位成員的各自出發 / 回程路線一併刪除
  await db.batch([
    db.delete(tripMembers).where(and(eq(tripMembers.tripId, trip.id), eq(tripMembers.userId, userId))),
    db.delete(tripStops).where(and(eq(tripStops.tripId, trip.id), eq(tripStops.memberId, userId))),
    db.update(tripChecklist).set({ assigneeId: null }).where(and(eq(tripChecklist.tripId, trip.id), eq(tripChecklist.assigneeId, userId))),
  ]);
  return c.json({ ok: true });
});

/* ---- 地點 ---- */
router.post('/:id/stops', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const b = await c.req.json();
  const db = getDb(c);
  const fields = stopFields(trip, { date: null, ...b }, false);
  await applyCustomCategory(db, fields);
  await checkLane(db, trip, fields);
  if (fields.sortOrder === undefined) {
    // 預設加到該天最後
    const row = await db.select({ v: max(tripStops.sortOrder) }).from(tripStops).where(and(
      eq(tripStops.tripId, trip.id),
      fields.date ? eq(tripStops.date, fields.date) : isNull(tripStops.date),
    )).get();
    fields.sortOrder = (row?.v ?? 0) + 1;
  }
  const stop = await db.insert(tripStops).values({ ...fields, tripId: trip.id, createdById: c.get('user').id }).returning().get();
  return c.json(stopJson(stop), 201);
});

router.put('/:id/stops/:stopId', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const patch = stopFields(trip, await c.req.json(), true);
  const db = getDb(c);
  await applyCustomCategory(db, patch);
  const where = and(eq(tripStops.id, toId(c.req.param('stopId'))), eq(tripStops.tripId, trip.id));
  if (patch.memberId) await checkLane(db, trip, patch, await db.select({ date: tripStops.date }).from(tripStops).where(where).get());
  const stop = Object.keys(patch).length
    ? await db.update(tripStops).set(patch).where(where).returning().get()
    : await db.select().from(tripStops).where(where).get();
  if (!stop) throw new HttpError(404, '找不到地點');
  return c.json(stopJson(stop));
});

// 一次更新多個地點的日期 / 時間 / 順序 / 交通方式 / 備選（自動排時間、最佳順序、替換備選），D1 一次往返
const BULK_FIELDS = ['date', 'startTime', 'endTime', 'sortOrder', 'arriveMode', 'arriveCost', 'isBackup'];
router.patch('/:id/stops', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const { updates } = await c.req.json();
  if (!Array.isArray(updates) || !updates.length || updates.length > 100) throw new HttpError(400, '更新資料不正確');
  const db = getDb(c);
  const statements = updates.map((u) => {
    const picked = Object.fromEntries(BULK_FIELDS.filter((k) => u?.[k] !== undefined).map((k) => [k, u[k]]));
    const patch = stopFields(trip, picked, true);
    if (!Object.keys(patch).length) throw new HttpError(400, '更新資料不正確');
    return db.update(tripStops).set(patch)
      .where(and(eq(tripStops.id, toId(u.id)), eq(tripStops.tripId, trip.id))).returning();
  });
  const results = await db.batch(statements);
  return c.json(results.flat().map(stopJson));
});

router.delete('/:id/stops/:stopId', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const deleted = await getDb(c).delete(tripStops)
    .where(and(eq(tripStops.id, toId(c.req.param('stopId'))), eq(tripStops.tripId, trip.id)))
    .returning({ id: tripStops.id }).get();
  if (!deleted) throw new HttpError(404, '找不到地點');
  return c.json({ ok: true });
});

/* ---- 預訂（機票、住宿、車票…） ---- */
// 「YYYY-MM-DD」或「YYYY-MM-DDTHH:MM」（當地時間；沒填時間就只存日期）
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}(T([01]\d|2[0-3]):[0-5]\d)?$/;
// 其中一邊沒有時間時只比日期
const endsBefore = (start, end) => {
  const n = start.length === end.length ? start.length : 10;
  return end.slice(0, n) < start.slice(0, n);
};
function datetimeOrNull(value, label) {
  if (value == null || value === '') return null;
  const v = String(value).slice(0, 16);
  if (!DATETIME_RE.test(v)) throw new HttpError(400, `${label}格式不正確`);
  return v;
}

function bookingFields(b, partial) {
  const patch = {};
  const has = (k) => b[k] !== undefined;
  if (!partial || has('kind')) patch.kind = BOOKING_KINDS.includes(b.kind) ? b.kind : 'other';
  if (!partial || has('title')) patch.title = requireText(b.title, LIMITS.bookingTitle, '名稱');
  if (has('startAt')) patch.startAt = datetimeOrNull(b.startAt, '開始時間');
  if (has('endAt')) patch.endAt = datetimeOrNull(b.endAt, '結束時間');
  if (has('fromPlace')) patch.fromPlace = optionalText(b.fromPlace, LIMITS.bookingPlace, '地點')?.trim() || null;
  if (has('toPlace')) patch.toPlace = optionalText(b.toPlace, LIMITS.bookingPlace, '地點')?.trim() || null;
  if (has('reference')) patch.reference = optionalText(b.reference, LIMITS.bookingReference, '訂位代號')?.trim() || null;
  if (has('cost')) patch.cost = moneyOrNull(b.cost, '金額');
  if (has('currency')) patch.currency = currencyOrNull(b.currency);
  if (has('notes')) patch.notes = optionalText(b.notes, LIMITS.bookingNotes, '備註') || null;
  if (has('lat') || has('lng')) {
    // 位置可清除（兩個都給 null）；有值時兩個都要合理
    if (b.lat == null && b.lng == null) {
      patch.lat = null;
      patch.lng = null;
    } else {
      const lat = Number(b.lat);
      const lng = Number(b.lng);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        throw new HttpError(400, '位置座標不正確');
      }
      patch.lat = lat;
      patch.lng = lng;
    }
  }
  if (has('url')) {
    const url = optionalText(b.url, LIMITS.bookingUrl, '連結')?.trim() || null;
    if (url && !/^https?:\/\//i.test(url)) throw new HttpError(400, '連結請以 http:// 或 https:// 開頭');
    patch.url = url;
  }
  return patch;
}

router.post('/:id/bookings', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const fields = bookingFields(await c.req.json(), false);
  if (fields.startAt && fields.endAt && endsBefore(fields.startAt, fields.endAt)) throw new HttpError(400, '結束時間不可早於開始時間');
  const db = getDb(c);
  const { n } = await db.select({ n: count() }).from(tripBookings).where(eq(tripBookings.tripId, trip.id)).get();
  if (n >= MAX_BOOKINGS) throw new HttpError(400, `每個行程最多 ${MAX_BOOKINGS} 筆預訂`);
  const row = await db.insert(tripBookings).values({ ...fields, tripId: trip.id, createdById: c.get('user').id }).returning().get();
  return c.json(rowJson(row), 201);
});

router.put('/:id/bookings/:bookingId', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const patch = bookingFields(await c.req.json(), true);
  const db = getDb(c);
  const where = and(eq(tripBookings.id, toId(c.req.param('bookingId'))), eq(tripBookings.tripId, trip.id));
  const current = await db.select().from(tripBookings).where(where).get();
  if (!current) throw new HttpError(404, '找不到預訂');
  const startAt = patch.startAt !== undefined ? patch.startAt : current.startAt;
  const endAt = patch.endAt !== undefined ? patch.endAt : current.endAt;
  if (startAt && endAt && endsBefore(startAt, endAt)) throw new HttpError(400, '結束時間不可早於開始時間');
  const row = Object.keys(patch).length ? await db.update(tripBookings).set(patch).where(where).returning().get() : current;
  return c.json(rowJson(row));
});

router.delete('/:id/bookings/:bookingId', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const deleted = await getDb(c).delete(tripBookings)
    .where(and(eq(tripBookings.id, toId(c.req.param('bookingId'))), eq(tripBookings.tripId, trip.id)))
    .returning({ id: tripBookings.id }).get();
  if (!deleted) throw new HttpError(404, '找不到預訂');
  return c.json({ ok: true });
});

/* ---- 出發前準備清單 ---- */
async function checkAssignee(db, trip, assigneeId) {
  if (assigneeId == null) return;
  const member = await db.select({ id: tripMembers.id }).from(tripMembers)
    .where(and(eq(tripMembers.tripId, trip.id), eq(tripMembers.userId, assigneeId))).get();
  if (!member) throw new HttpError(400, '負責人必須是行程成員');
}

function checklistFields(b, partial) {
  const patch = {};
  const has = (k) => b[k] !== undefined;
  if (!partial || has('title')) patch.title = requireText(b.title, LIMITS.checklistItem, '項目');
  if (!partial || has('section')) patch.section = CHECKLIST_SECTIONS.includes(b.section) ? b.section : 'other';
  if (has('done')) patch.done = !!b.done;
  if (has('assigneeId')) patch.assigneeId = b.assigneeId == null ? null : toId(b.assigneeId);
  if (has('sortOrder')) patch.sortOrder = Number(b.sortOrder) || 0;
  return patch;
}

// 新增一個項目，或一次新增多個（套用範本）：{ items: [{ title, section }] }
router.post('/:id/checklist', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const b = await c.req.json();
  const many = Array.isArray(b.items);
  const list = many ? b.items : [b];
  if (!list.length || list.length > 60) throw new HttpError(400, '項目數量不正確');
  const db = getDb(c);
  const stats = await db.select({ n: count(), top: max(tripChecklist.sortOrder) }).from(tripChecklist).where(eq(tripChecklist.tripId, trip.id)).get();
  if (stats.n + list.length > MAX_CHECKLIST) throw new HttpError(400, `每個行程最多 ${MAX_CHECKLIST} 個準備項目`);
  const rows = [];
  let order = stats.top ?? 0;
  for (const item of list) {
    const fields = checklistFields(item || {}, false);
    await checkAssignee(db, trip, fields.assigneeId);
    order += 1;
    rows.push({ sortOrder: order, ...fields, tripId: trip.id });
  }
  // D1 每個查詢最多 100 個參數：一筆一個 INSERT，放在同一個 batch 一次送出
  const created = (await db.batch(rows.map((r) => db.insert(tripChecklist).values(r).returning()))).flat();
  return c.json(many ? created.map(rowJson) : rowJson(created[0]), 201);
});

router.put('/:id/checklist/:itemId', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const patch = checklistFields(await c.req.json(), true);
  const db = getDb(c);
  await checkAssignee(db, trip, patch.assigneeId);
  const where = and(eq(tripChecklist.id, toId(c.req.param('itemId'))), eq(tripChecklist.tripId, trip.id));
  const row = Object.keys(patch).length
    ? await db.update(tripChecklist).set(patch).where(where).returning().get()
    : await db.select().from(tripChecklist).where(where).get();
  if (!row) throw new HttpError(404, '找不到項目');
  return c.json(rowJson(row));
});

router.delete('/:id/checklist/:itemId', async (c) => {
  const trip = await assertTripAccess(c, c.req.param('id'));
  const deleted = await getDb(c).delete(tripChecklist)
    .where(and(eq(tripChecklist.id, toId(c.req.param('itemId'))), eq(tripChecklist.tripId, trip.id)))
    .returning({ id: tripChecklist.id }).get();
  if (!deleted) throw new HttpError(404, '找不到項目');
  return c.json({ ok: true });
});

export default router;
