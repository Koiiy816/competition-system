const test = require('node:test');
const assert = require('node:assert/strict');
const Participant = require('../models/Participant');
const Schedule = require('../models/Schedule');
const Competition = require('../models/Competition');
const Result = require('../models/Result');
const CombinedRun = require('../models/TrampolineCombinedRun');
const controller = require('../controllers/resultController');
const {recalculateStrengthResults} = require('../utils/strengthResults');
const query = value => ({select() {return this;}, populate() {return this;}, sort() {return this;}, lean() {return this;},
  then(resolve, reject) {return Promise.resolve(value).then(resolve, reject);}});
const response = () => ({status(code) {this.code = code;return this;}, json(body) {this.body = body;return this;}});
function fixture(t, sportType = 'wushu', name = '拳术', format = 'individual') {
  const plan = {dives: [{actionCode:'101A',difficulty:1.2}]};
  const participant = {_id:'entry',competition:'c',checkInStatus:'checked',event:name,additionalInfo:{divingPlan:plan}};
  if (format === 'synchronized') Object.assign(participant, {isVirtualTeam:true,teamMembers:[
    {checkInStatus:'checked',additionalInfo:{divingPlan:plan}}, {checkInStatus:'checked',additionalInfo:{divingPlan:plan}}
  ]});
  const schedule = {_id:'s',competition:'c',name,participants:['entry'],judgeCount:5,status:'ongoing',scoringMode:'diving',divingFormat:format};
  const previous = {_id:'r',competition:'c',schedule:'s',participant:'entry',submittedBy:'admin',status:'pending',async save() {writes.push(this);}};
  const writes = [];
  t.mock.method(Participant,'findById', () => query(participant));
  t.mock.method(Schedule,'findById', () => query(schedule));
  t.mock.method(Competition,'findById', () => query({sportType}));
  t.mock.method(CombinedRun,'findOne', () => query(null));
  t.mock.method(Result,'findOne', () => query(null));
  t.mock.method(Result,'findById', () => query(previous));
  t.mock.method(Result,'create', async data => {writes.push(data);return data;});
  t.mock.method(Result,'findByIdAndUpdate', async (id,data) => {writes.push(data);return data;});
  const run = async (method, body) => {
    const res = response();
    await controller[method]({params:{competitionId:'c',id:'r'},body,user:{id:'admin',roles:['admin']}},res,error => {throw error;});
    return res;
  };
  const status = value => {
    participant.checkInStatus = value;
    participant.teamMembers?.forEach(member => {member.checkInStatus = value;});
  };
  return {participant,schedule,writes,run,status};
}
const scoringCases = [
  ['武术','wushu','拳术','submitScore',{scores:Array(5).fill(8)}],
  ['普通赛事','other','普通项目','submitScore',{scores:Array(5).fill(8)}],
  ['蹦床小网','trampoline','小网U8组男子个人','submitScore',{scores:[8,9]}],
  ['蹦床大网','trampoline','大网U8组蹦床个人','submitScore',{scores:Array(7).fill(8),routineIndex:0}],
  ['蹦床操','trampoline','小学组 蹦床操','submitScore',{scores:Array(7).fill(8)}],
  ['个人跳水','diving','男子跳水','submitDivingScore',{dives:[{scores:Array(5).fill(8)}]}],
  ['双人跳水','diving','双人跳水','submitDivingScore',{dives:[{scores:Array(5).fill(8)}]},'synchronized'],
  ['素质力量','diving','素质力量','submitStrengthScore',{events:[{actionName:'提膝跳',rawScore:12}]}]
];
for (const [label,sport,name,method,data,format] of scoringCases) {
  test(`${label}：未检录和缺席均拒绝裁判录分，不能写入任何成绩`, async t => {
    const f = fixture(t,sport,name,format);
    for (const status of ['not_checked','absent']) {
      f.status(status);
      const res = await f.run(method,{scheduleId:'s',participantId:'entry',deduction:0,...data});
      assert.equal(res.code,400,JSON.stringify(res.body));
      assert.match(res.body.message,/检录|checked/i);
      assert.equal(f.writes.length,0);
    }
  });
}
for (const sport of ['wushu','diving','trampoline','other']) {
  test(`${sport}：通用创建、编辑和导入也不能绕过检录校验，已检录时可正常保存`, async t => {
    const f = fixture(t,sport);
    for (const state of ['not_checked','absent','checked']) {
      f.status(state);
      const body = {schedule:'s',participant:'entry',score:8};
      const created = await f.run('createResult',{...body});
      const updated = await f.run('updateResult',{score:8});
      const imported = await f.run('importResults',{results:[{...body}]});
      const verified = await f.run('verifyResult',{});
      assert.equal(verified.code,state === 'checked' ? 200 : 400);
      assert.equal(created.code,state === 'checked' ? 201 : 400);
      assert.equal(updated.code,state === 'checked' ? 200 : 400);
      assert.equal(imported.body.data.successful,state === 'checked' ? 1 : 0);
      assert.equal(imported.body.data.failed,state === 'checked' ? 0 : 1);
      if (state !== 'checked') assert.equal(f.writes.length,0);
    }
    assert.equal(f.writes.length,4);
  });
}
test('双人队员检录不一致时，普通编辑和逐动作跳水录分均被拒绝', async t => {
  const f = fixture(t,'diving','双人跳水','synchronized');
  f.participant.teamMembers[1].checkInStatus = 'not_checked';
  assert.equal((await f.run('updateResult',{score:8})).code,400);
  assert.equal((await f.run('submitDivingScore',{scheduleId:'s',participantId:'entry',dives:[{scores:Array(5).fill(8)}]})).code,400);
  assert.equal(f.writes.length,0);
});
test('素质力量移除未检录/缺席选手后，其他人的小项积分与总名次立即重算', async t => {
  const rows = [30,20,10].map((rawScore,i) => ({_id:`r${i}`,participant:{_id:`p${i}`,checkInStatus:'checked'},
    details:{events:[{actionName:'提膝跳',rawScore,direction:'desc'}]}, async save() {}}));
  let stored = rows;
  t.mock.method(Result,'find', filter => {assert.equal(filter.schedule,'s');return query(stored);});
  t.mock.method(Result,'deleteMany', async filter => {assert.equal(filter.schedule,'s');stored = stored.filter(row => !filter._id.$in.includes(row._id));});
  await recalculateStrengthResults('c','s','admin');
  assert.deepEqual(rows.map(row => row.score),[20,18,17]);
  rows[0].participant.checkInStatus = 'not_checked';
  const remaining = await recalculateStrengthResults('c','s','admin');
  assert.deepEqual(remaining.map(row => [row.score,row.rank]),[[20,1],[18,2]]);
  assert.equal(stored.length,2);
  rows[1].participant.checkInStatus = 'absent';
  const final = await recalculateStrengthResults('c','s','admin');
  assert.equal(final[0].score,20);
  assert.equal(final[0].rank,1);
  assert.equal(stored.length,1);
});
test('成绩导出排除未检录、缺席和队员状态不一致的历史残留分', async t => {
  const rows = ['checked','not_checked','absent'].map((checkInStatus,i) => ({_id:`r${i}`,participant:{checkInStatus},score:99,status:'verified'}));
  t.mock.method(Result,'find', () => query(rows));
  const res = response();
  await controller.exportResults({params:{competitionId:'c'}},res,error => {throw error;});
  assert.equal(res.code,200);
  assert.equal(res.body.count,1);
  assert.equal(res.body.data[0].id,'r0');
});

test('奖项和团体统计同样排除未检录、缺席、混合检录和未确认成绩', async t => {
  const AwardConfirmation = require('../models/AwardConfirmation');
  const {getAwards} = require('../controllers/awardController');
  const participant = (id,checkInStatus) => ({_id:id,name:id,schoolName:'测试单位',checkInStatus});
  const rows = [
    {participant:participant('checked','checked'),status:'verified'},
    {participant:participant('unchecked','not_checked'),status:'verified'},
    {participant:participant('absent','absent'),status:'verified'},
    {participant:participant('pending','checked'),status:'pending'},
    {participant:{...participant('mixed','checked'),isVirtualTeam:true,teamMembers:[{checkInStatus:'checked'},{checkInStatus:'absent'}]},status:'verified'}
  ].map(row => ({...row,schedule:'s',score:99}));
  t.mock.method(Competition,'findById',() => query({_id:'c',name:'测试赛事'}));
  t.mock.method(Schedule,'find',() => query([{_id:'s',name:'拳术'}]));
  t.mock.method(Result,'find',() => query(rows));
  t.mock.method(AwardConfirmation,'find',() => query([]));
  const res = response();
  await getAwards({params:{competitionId:'c'}},res,error => {throw error;});
  assert.equal(res.body.data.eventAwards[0].count,1);
  assert.equal(res.body.data.eventAwards[0].awards[0].recipientKey,'checked');
});
