// Checks the "Moj Boty trenutak" rules (lib/boty-campaign-rules.ts).
// Run: node --experimental-strip-types apps/web/scripts/test-boty-campaign.mts
import assert from 'node:assert/strict';
import * as R from '../src/lib/boty-campaign-rules.ts';
const U = (s: string) => Date.parse(s);
// rounds
let r = R.roundAt(U('2026-12-01T00:00:00Z')); assert.equal(r.id,'2026-12-r01'); assert.equal(r.end.toISOString(),'2026-12-04T00:00:00.000Z');
r = R.roundAt(U('2026-12-27T23:59:59Z')); assert.equal(r.id,'2026-12-r09');
r = R.roundAt(U('2026-12-31T12:00:00Z')); assert.equal(r.id,'2026-12-r10'); assert.equal(r.end.toISOString(),'2027-01-01T00:00:00.000Z');
r = R.roundAt(U('2027-02-28T12:00:00Z')); assert.equal(r.id,'2027-02-r10'); assert.equal(r.start.toISOString(),'2027-02-28T00:00:00.000Z');
assert.equal(R.nextRound(R.parseRoundId('2026-12-r10')!).id,'2027-01-r01');
assert.equal(R.parseRoundId('2026-12-r11'),null);
const ms = R.monthRounds('2026-12'); assert.equal(ms.length,10);
for (let i=1;i<10;i++) assert.equal(ms[i].start.getTime(), ms[i-1].end.getTime());
assert.equal(R.roundForApproval(U('2026-12-03T01:00:00Z')).id,'2026-12-r02'); // <24h left
assert.equal(R.roundForApproval(U('2026-12-02T23:00:00Z')).id,'2026-12-r01');
// scoring
const e = (id: string, a: string, likes: number, installs=0, networks=0, jury: number|null=null) => ({memeId:id,authorId:a,likes,installs,networks,jury});
let s = R.scoreEntries([e('a','A',100,0,0,2), e('b','B',90,0,0,10), e('c','C',20,1,2)]);
assert.equal(s[0].memeId,'b'); // 0.7*0.9+0.3 = 0.93 > 0.7+0.06
assert.equal(s.find(x=>x.memeId==='c')!.votes, 40); assert.equal(s.find(x=>x.memeId==='c')!.confirmed, 30);
// minimum: network bonus does not count toward 25
s = R.scoreEntries([e('a','A',20,0,3)]); assert.equal(R.pickRoundWinners(s,1,new Set()).length,0);
s = R.scoreEntries([e('a','A',15,1)]); assert.equal(R.pickRoundWinners(s,1,new Set()).length,1);
// excluded author, one per author, carry slots
s = R.scoreEntries([e('a','A',100), e('b','B',50), e('c','C',30), e('d','C',29)]);
assert.deepEqual(R.pickRoundWinners(s,2,new Set(['A'])).map(x=>x.memeId),['b','c']);
assert.deepEqual(R.pickRoundWinners(s,3,new Set(['A'])).map(x=>x.memeId),['b','c']);
// month winner by votes
assert.equal(R.pickMonthWinner(R.scoreEntries([e('a','A',24), e('b','B',30), e('c','C',40,0,0,0)]))!.memeId,'c');
assert.equal(R.pickMonthWinner(R.scoreEntries([e('a','A',24)])), null);
console.log('all rules tests passed');
