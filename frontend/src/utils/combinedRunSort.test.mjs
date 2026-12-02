import test from 'node:test';
import assert from 'node:assert/strict';
import { compareCombinedRunSchedules, sortSchedulesWithCombinedRuns } from './combinedRunSort.js';

test('合并出场的年龄组按管理员指定顺序连续显示', () => {
  const rows = [
    { _id: 'u10', combinedRunId: 'male-run', combinedRunOrder: 3, order: 1 },
    { _id: 'u14', combinedRunId: 'male-run', combinedRunOrder: 1, order: 5 },
    { _id: 'u8', combinedRunId: 'male-run', combinedRunOrder: 2, order: 2 }
  ];
  assert.deepEqual(rows.sort(compareCombinedRunSchedules).map((row) => row._id), ['u14', 'u8', 'u10']);
});

test('合并出场会保持连续，不被原有项目顺序插入打断', () => {
  const rows = [
    { _id: 'u14', combinedRunId: 'male-run', combinedRunName: '男子合并', combinedRunOrder: 1, order: 10 },
    { _id: 'ordinary', order: 20 },
    { _id: 'u10', combinedRunId: 'male-run', combinedRunName: '男子合并', combinedRunOrder: 2, order: 30 }
  ];
  assert.deepEqual(sortSchedulesWithCombinedRuns(rows).map((row) => row._id), ['u14', 'u10', 'ordinary']);
});
