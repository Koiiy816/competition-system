import { compareCourts } from './courtSort.js';

export const getResultPrintCourts = (results = [], schedules = []) => [...new Set([
  ...results.filter(result => !result.participant?.isTest).map(result => result.schedule),
  ...schedules
].flatMap(schedule => Array.isArray(schedule?.courts) ? schedule.courts : [schedule?.court || schedule?.location])
  .map(court => String(court || '').trim()).filter(Boolean))].sort(compareCourts);
