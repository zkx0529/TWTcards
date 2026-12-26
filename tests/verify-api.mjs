import { resetDemoData } from './helpers/reset.mjs';
// 针对新版 API（8799，独立库）的后端行为验证。
// 覆盖 #1 #3 #4 #9 #13 #17 #19 #22 #23。
const API = 'http://127.0.0.1:8811';

const cmd = async (type, actorId, payload = {}) => {
  const res = await fetch(`${API}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, actorId, payload }),
  });
  return res.json();
};
const state = async () => (await (await fetch(`${API}/api/state`)).json()).data;

const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

await resetDemoData(API);
// #22 初始密码
check('#22 演示账号可用 123456 登录', (await cmd('login', '', { account: 'admin', password: '123456' })).ok);
check('#22 旧密码 admin 已失效', !(await cmd('login', '', { account: 'admin', password: 'admin' })).ok);
check('#22 旧密码 demo1234 已失效', !(await cmd('login', '', { account: 'test_vip7', password: 'demo1234' })).ok);

// #9 新用户初始余额 0
await cmd('register', '', { username: 'brand_new', email: 'bn@twt.local', password: 'abc123456' });
const newbie = (await state()).users.find((u) => u.username === 'brand_new');
check('#9 新注册用户初始余额为 0', newbie.tb === 0, `实际 ${newbie.tb}`);

// #4 VIP 按输入落库
for (const vip of [0, 3, 7]) {
  await cmd('adminCreateUser', 'u-admin', { username: `vip_${vip}`, vip, tb: 0, role: 'user' });
}
const users = (await state()).users;
check('#4 VIP=0 落库正确', users.find((u) => u.username === 'vip_0')?.vip === 0);
check('#4 VIP=3 落库正确', users.find((u) => u.username === 'vip_3')?.vip === 3);
check('#4 VIP=7 落库正确', users.find((u) => u.username === 'vip_7')?.vip === 7);
check('#4 越界 VIP 被拒绝', !(await cmd('adminCreateUser', 'u-admin', { username: 'vip_9', vip: 9, tb: 0, role: 'user' })).ok);

// #3/#22 自定义密码
await cmd('adminCreateUser', 'u-admin', { username: 'custom_pwd', vip: 2, tb: 500000, role: 'user', loginPassword: 'mypass99', paymentPin: '654321' });
check('#3 自定义登录密码可登录', (await cmd('login', '', { account: 'custom_pwd', password: 'mypass99' })).ok);
const customUser = (await state()).users.find((u) => u.username === 'custom_pwd');
// 用错误的自定义支付密码购买应被拒，用正确的应通过 —— 证明建号时指定的支付密码确实生效
const wrongCustomPin = await cmd('buyTrade', customUser.id, { id: 't-3', method: 'now', pin: '111111' });
check('#3 自定义支付密码生效（错密码被拒）', !wrongCustomPin.ok, wrongCustomPin.error);
const rightCustomPin = await cmd('buyTrade', customUser.id, { id: 't-3', method: 'now', pin: '654321' });
check('#3 自定义支付密码生效（正确密码可支付）', rightCustomPin.ok, rightCustomPin.error);

// #1 分类 CRUD
const catCreated = await cmd('addCategory', 'u-admin', { name: '周边', sortOrder: 5 });
check('#1 新增分类成功', catCreated.ok);
const catId = catCreated.data.result.categoryId;
await cmd('updateCategory', 'u-admin', { id: catId, name: '周边专区', sortOrder: 9 });
const updatedCat = (await state()).shopCategories.find((c) => c.id === catId);
check('#1 分类可重命名与排序', updatedCat.name === '周边专区' && updatedCat.sortOrder === 9, `${updatedCat.name}/${updatedCat.sortOrder}`);
check('#1 分类重名被拒绝', !(await cmd('addCategory', 'u-admin', { name: '周边专区', sortOrder: 1 })).ok);

// #19 系列批量添加
const batch = await cmd('createSeriesBatch', 'u-admin', { names: ['甲系列', '乙系列', '丙系列'], year: '2025年度' });
check('#19 批量添加 3 个系列', batch.ok && batch.data.result.created.length === 3, `创建 ${batch.data?.result?.created?.length}`);
const series = (await state()).series.filter((s) => ['甲系列', '乙系列', '丙系列'].includes(s.name));
check('#19 新系列归一化到 2025 年度', series.length === 3 && series.every((s) => s.year === '2025'), series.map((s) => `${s.name}:${s.year}`).join(','));
check('#19 被引用系列不可删除', !(await cmd('deleteSeries', 'u-admin', { id: 's-anniv' })).ok);

// #13 AI 标记
await cmd('updateTrade', 'u-seller0', { id: 't-1', patch: { aiVerified: true } });
check('#13 AI验真标记可持久化', (await state()).trades.find((t) => t.id === 't-1').aiVerified === true);

// #17 订单号核销
const buy = await cmd('buyTrade', 'u-admin', { id: 't-2', method: 'now', pin: '123456' });
check('购买成功并生成订单', buy.ok);
const order = (await state()).orders.find((o) => o.tradeId === 't-2');
check('订单存在且待核销', order?.status === 'pending_delivery', order?.status);
const byOrderNo = await cmd('verifyCode', 'u-admin', { code: order.code });
check('#17 用订单号核销成功', byOrderNo.data?.result?.ok === true, byOrderNo.data?.result?.message);
const afterVerify = (await state()).orders.find((o) => o.id === order.id);
check('#17 核销后状态与时间已写入', afterVerify.status === 'delivered' && Boolean(afterVerify.deliveredAt));
check('#17 同一交付码不可二次核销', (await cmd('verifyCode', 'u-admin', { code: order.deliveryCode })).data?.result?.ok === false);

// #23 拍卖首次出价后免密
const auction = await cmd('createAuction', 'u-seller7', {
  input: {
    seriesId: 's-anniv', cardCode: '29', ability: 143, advance: 0, enhance: 0, breakLevel: 0,
    specials: [], addons: [], startPrice: 10000, minIncrement: 1000,
    startAt: new Date(Date.now() - 60000).toISOString(),
    endAt: new Date(Date.now() + 3600000).toISOString(),
  },
});
check('拍卖创建成功', auction.ok, auction.error);
const auctionId = auction.data?.result?.auctionId;
check('首次出价缺密码被拒', !(await cmd('placeBid', 'u-buyer', { auctionId, amount: 10000, pin: '' })).ok);
check('首次出价错密码被拒', !(await cmd('placeBid', 'u-buyer', { auctionId, amount: 10000, pin: '000000' })).ok);
const firstBid = await cmd('placeBid', 'u-buyer', { auctionId, amount: 10000, pin: '123456' });
check('#23 首次出价成功且标记 needPin', firstBid.ok && firstBid.data.result.needPin === true);
const secondBid = await cmd('placeBid', 'u-buyer', { auctionId, amount: 11000, pin: '' });
check('#23 后续加价免密成功', secondBid.ok && secondBid.data.result.needPin === false, secondBid.error);
const freshBidder = await cmd('placeBid', 'u-seller0', { auctionId, amount: 12000, pin: '' });
check('#23 新用户首次出价仍需密码', !freshBidder.ok, freshBidder.error);

// 会话：幽灵 actor 不应落到别人头上
check('会话无效时不冒充其他用户', !(await cmd('buyTrade', 'u-ghost', { id: 't-1', method: 'now', pin: '123456' })).ok);

const failed = results.filter((r) => !r.ok);
console.log(`\n=== 汇总：${results.length - failed.length}/${results.length} 通过 ===`);
if (failed.length) process.exitCode = 1;