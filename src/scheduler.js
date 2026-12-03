const cron = require('node-cron');
const db = require('./db');
const engine = require('./engine');

const jobs = new Map();

function unschedule(id) {
  (jobs.get(id) || []).forEach((j) => j.stop());
  jobs.delete(id);
}

function schedule(wf) {
  unschedule(wf.id);
  if (!wf.enabled) return;
  const graph = JSON.parse(wf.graph);
  const list = [];
  for (const n of graph.nodes) {
    if (n.type !== 'trigger.schedule') continue;
    const expr = (n.config && n.config.cron) || '*/5 * * * *';
    if (!cron.validate(expr)) continue;
    const tz = (n.config && n.config.timezone) || process.env.TZ || 'Europe/Istanbul';
    list.push(cron.schedule(expr, () => {
      engine.execute(wf.id, 'schedule', { scheduledAt: new Date().toISOString() }, n.id)
        .catch((e) => console.error('[scheduler]', e.message));
    }, { timezone: tz }));
  }
  if (list.length) jobs.set(wf.id, list);
}

function init() {
  for (const wf of db.prepare('SELECT * FROM workflows WHERE enabled=1').all()) schedule(wf);
  console.log(`[scheduler] ${jobs.size} workflow zamanlandı`);
}

module.exports = { init, schedule, unschedule };
