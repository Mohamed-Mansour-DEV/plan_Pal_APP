// Cross-field rules that standard JSON Schema cannot express. Ownership, entitlement,
// current versions and transactional checks require domain services, not this helper.
function wallTime(instant, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instant));
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
}
export function semanticErrors(schemaName, data, { timezone = 'UTC' } = {}) {
  const errors = [];
  const issue = (field, message) => errors.push({ field, message });
  const interval = (value, field = 'end_at') => {
    if (value?.start_at && value?.end_at && Date.parse(value.start_at) >= Date.parse(value.end_at)) issue(field, 'Must be later than start_at.');
  };
  if (['DateRange', 'PlanCreate'].includes(schemaName)) {
    if (Boolean(data.from) !== Boolean(data.to)) issue('to', 'from and to must be supplied together.');
    if (data.from && data.to) {
      if (Date.parse(data.to) <= Date.parse(data.from)) issue('to', 'Must be later than from.');
      else if (wallTime(data.to, timezone) - wallTime(data.from, timezone) > 31 * 86400000) issue('to', 'Range cannot exceed 31 local calendar days.');
    }
  }
  if (['Availability', 'AvailabilityCreate', 'ScheduleBlock', 'ScheduleCreate', 'SchedulePatch', 'RescheduleAction', 'Placement'].includes(schemaName)) interval(data);
  if (['SchedulePage', 'AvailabilityPage'].includes(schemaName)) {
    data.items.forEach((item, index) => interval(item, `items.${index}.end_at`));
  }
  if (schemaName === 'AppliedPlan') {
    data.blocks.forEach((block, index) => interval(block, `blocks.${index}.end_at`));
  }
  if (schemaName === 'PlanProposal') {
    data.unchanged_blocks.forEach((block, index) => interval(block, `unchanged_blocks.${index}.end_at`));
    const ids = new Set(), tasks = new Set();
    for (const placement of data.placements) {
      interval(placement);
      if (ids.has(placement.id)) issue('placements', 'Duplicate placement ID.');
      if (tasks.has(placement.task_id)) issue('placements', 'A task cannot have split placements.');
      ids.add(placement.id); tasks.add(placement.task_id);
    }
  }
  if (['UserProfile', 'ProfilePatch'].includes(schemaName)) {
    if (data.timezone) {
      try { new Intl.DateTimeFormat('en', { timeZone: data.timezone }).format(); }
      catch { issue('timezone', 'Unknown IANA timezone.'); }
    }
    for (const key of ['goals', 'responsibilities']) {
      if (!data[key]) continue;
      if (data[key].filter(item => item.active).length > 5) issue(key, 'At most five active entries.');
      if (new Set(data[key].map(item => item.id)).size !== data[key].length) issue(key, 'IDs must be unique.');
    }
  }
  if (schemaName === 'Job' && data.attempt > data.max_attempts) issue('attempt', 'Attempt exceeds configured bound.');
  if (schemaName === 'TaskDetail') {
    interval(data.block, 'block.end_at');
    if (data.classification.task_id !== data.task.id) issue('classification.task_id', 'Must match task.');
    if (data.classification.state !== data.task.classification_status) issue('classification.state', 'Must match task classification_status.');
    if (data.block && (data.block.task_id !== data.task.id || data.block.owner_id !== data.task.owner_id)) issue('block', 'Must belong to this owned task.');
  }
  return errors;
}
