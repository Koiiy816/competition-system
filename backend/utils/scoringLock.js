// 检录与录分共用同一把锁，避免撤销检录后在途保存请求重新写回成绩。
const locks = new Map();
async function acquireLock(key) {
  while (locks.has(key)) await locks.get(key);
  let release;
  locks.set(key, new Promise(resolve => { release = resolve; }));
  releases.set(key, release);
}
const releases = new Map();
function releaseLock(key) {
  const release = releases.get(key);
  releases.delete(key);
  locks.delete(key);
  release?.();
}
async function acquireScoringLocks(scheduleId, participantIds) {
  const keys = [...new Set([`strength_${scheduleId}`, ...participantIds.flatMap(id => [
    `${scheduleId}_${id}`, `diving_${scheduleId}_${id}`
  ])])].sort();
  for (const key of keys) await acquireLock(key);
  return () => keys.reverse().forEach(releaseLock);
}
module.exports = { acquireLock, releaseLock, acquireScoringLocks };
