const crypto = require('crypto');
const db = require('./db');
const { render, slug } = require('./template');
const { NODE_TYPES, COMMON_FIELDS, redactConfig } = require('./nodes');

const MAX_STEPS = Number(process.env.MAX_STEPS || 200);
const MAX_JSON = 20000;

function ser(v) {
  let s = JSON.stringify(v === undefined ? null : v);
  if (s && s.length > MAX_JSON) s = JSON.stringify({ _truncated: true, preview: s.slice(0, MAX_JSON) });
  return s;
}

// Ham ayarları şablonları çözerek, alan tipine göre dönüştür
function resolveConfig(def, node, ctx) {
  const raw = node.config || {};
  const out = {};
  const fields = [...def.fields, ...(node.type.startsWith('trigger.') ? [] : COMMON_FIELDS)];
  for (const f of fields) {
    let v = raw[f.key] !== undefined ? raw[f.key] : f.default;
    if (f.type === 'json') {
      if (v === '' || v == null) { out[f.key] = undefined; continue; }
      if (typeof v === 'string') {
        try { v = JSON.parse(v); } catch { throw new Error(`"${f.label}" geçerli bir JSON değil`); }
      }
      out[f.key] = render(v, ctx);
    } else if (f.type === 'number') {
      out[f.key] = Number(render(v, ctx));
    } else if (f.type === 'checkbox') {
      out[f.key] = v === true || v === 'true';
    } else {
      const r = render(v == null ? '' : v, ctx);
      out[f.key] = r !== null && typeof r === 'object' ? JSON.stringify(r) : r === undefined ? '' : r;
    }
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function execute(workflowId, trigger = 'manual', input = {}, triggerNodeId = null, actor = null) {
  const wf = db.prepare('SELECT * FROM workflows WHERE id=?').get(workflowId);
  if (!wf) throw new Error('Workflow bulunamadı');
  const graph = JSON.parse(wf.graph);
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const runId = crypto.randomUUID();
  const t0 = Date.now();

  db.prepare('INSERT INTO runs(id,workflow_id,workflow_name,status,trigger,input,started_at,triggered_by) VALUES(?,?,?,?,?,?,?,?)')
    .run(runId, wf.id, wf.name, 'running', trigger, ser(input), t0, actor);

  const ctx = { trigger: input, nodes: {}, vars: {}, last: null, workflow: { id: wf.id, name: wf.name } };
  const logStep = db.prepare(`INSERT INTO run_steps(run_id,node_id,node_type,node_label,status,input,output,error,attempts,started_at,duration_ms)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`);

  let status = 'success';
  let error = null;

  try {
    let starts;
    if (triggerNodeId && nodes.has(triggerNodeId)) starts = [triggerNodeId];
    else {
      starts = graph.nodes.filter((n) => n.type === `trigger.${trigger}`).map((n) => n.id);
      if (!starts.length && trigger === 'manual') {
        const first = graph.nodes.find((n) => n.type.startsWith('trigger.'));
        if (first) starts = [first.id];
      }
    }
    if (!starts.length) throw new Error('Bu workflow\'da çalıştırılacak tetikleyici bulunamadı');

    const queue = starts.map((id) => ({ id }));
    let steps = 0;

    while (queue.length) {
      const { id } = queue.shift();
      const node = nodes.get(id);
      if (!node) continue;
      if (++steps > MAX_STEPS) throw new Error(`Adım limiti aşıldı (${MAX_STEPS}). Döngü olabilir.`);
      const def = NODE_TYPES[node.type];
      const label = node.label || def.label;
      const stepStart = Date.now();

      let cfg = {};
      let result;
      let attempts = 0;
      let stepErr = null;
      let failedOutput;

      try {
        cfg = resolveConfig(def, node, ctx);
      } catch (e) { stepErr = e; }

      if (!stepErr) {
        const maxRetries = Math.min(Math.max(cfg.retries || 0, 0), 5);
        for (;;) {
          attempts++;
          try {
            result = await def.run({ config: cfg, raw: node.config || {}, input, ctx, workflow: wf, node });
            stepErr = null;
            break;
          } catch (e) {
            stepErr = e;
            failedOutput = e.output;
            if (attempts > maxRetries) break;
            await sleep(1000 * attempts);
          }
        }
      }

      const duration = Date.now() - stepStart;
      if (stepErr) {
        logStep.run(runId, node.id, node.type, label, 'failed', ser(redactConfig(node.type, cfg)), ser(failedOutput), String(stepErr.message || stepErr), Math.max(attempts, 1), stepStart, duration);
        if (cfg.onError === 'continue') {
          const out = { error: String(stepErr.message || stepErr) };
          ctx.nodes[node.id] = out; ctx.nodes[slug(label)] = out; ctx.last = out;
          for (const e of graph.edges) if (e.from === node.id && (e.fromPort || 'out') === 'out') queue.push({ id: e.to });
          continue;
        }
        throw new Error(`"${label}" adımı başarısız: ${stepErr.message || stepErr}`);
      }

      let output = result;
      let port = 'out';
      if (result && typeof result === 'object' && 'output' in result && 'port' in result) { output = result.output; port = result.port; }
      if (node.type.startsWith('trigger.')) ctx.trigger = output;
      ctx.nodes[node.id] = output; ctx.nodes[slug(label)] = output; ctx.last = output;
      logStep.run(runId, node.id, node.type, label, 'success', ser(redactConfig(node.type, cfg)), ser(output), null, attempts, stepStart, duration);

      for (const e of graph.edges) if (e.from === node.id && (e.fromPort || 'out') === port) queue.push({ id: e.to });
    }
  } catch (e) {
    status = 'failed';
    error = String(e.message || e);
  }

  db.prepare('UPDATE runs SET status=?, output=?, error=?, finished_at=? WHERE id=?')
    .run(status, ser(ctx.last), error, Date.now(), runId);

  if (status === 'failed') {
    db.prepare('INSERT INTO notifications(title,message,level,workflow_id,created_at) VALUES(?,?,?,?,?)')
      .run(`Workflow başarısız: ${wf.name}`, error, 'error', wf.id, Date.now());
  }
  return { id: runId, status, error, durationMs: Date.now() - t0 };
}

module.exports = { execute };
