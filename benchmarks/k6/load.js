// k6 load script: one run per backend, phases one after another (k6 scenarios).
// benchmarks/suites/http.mjs replaces the CFG placeholder with:
//   { phases: [{ name, model: 'closed' | 'open', vus | rate, duration, set }], gap, requests: { programs, calculate } }
// Closed model: N virtual users, each sending the next request when the answer arrives.
// Open model: a fixed arrival rate, whatever the response time, so queueing shows in latency.
// Every response is compared byte for byte with the answer verified against the oracle.
import http from 'k6/http';
import { Rate } from 'k6/metrics';

const CFG = __CONFIG__;
const badResponses = new Rate('bad_responses');
const params = { headers: { 'Content-Type': 'application/json' } };

const scenarios = {};
const thresholds = {};
let offset = 0;
for (const p of CFG.phases) {
  const common = { startTime: `${offset}ms`, gracefulStop: '0s', env: { SET: p.set }, tags: { phase: p.name } };
  scenarios[p.name] =
    p.model === 'closed'
      ? { ...common, executor: 'constant-vus', vus: p.vus, duration: `${p.duration * 1000}ms` }
      : { ...common, executor: 'constant-arrival-rate', rate: p.rate, timeUnit: '1s', duration: `${p.duration * 1000}ms`, preAllocatedVUs: 64, maxVUs: 512 };
  // Always-true thresholds make k6 report these sub-metrics per phase in the summary.
  for (const metric of ['http_reqs', 'http_req_duration', 'bad_responses', 'http_req_failed', 'dropped_iterations']) {
    thresholds[`${metric}{scenario:${p.name}}`] = [metric === 'http_req_duration' ? 'max>=0' : metric === 'http_reqs' || metric === 'dropped_iterations' ? 'count>=0' : 'rate>=0'];
  }
  offset += (p.duration + CFG.gap) * 1000;
}

export const options = {
  scenarios,
  thresholds,
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  userAgent: 'mortgage-lab-benchmark',
};

export function setup() {
  console.log(`K6_START ${Date.now()}`); // phases start right after setup
}

export default function () {
  const list = CFG.requests[__ENV.SET];
  const req = list[(__VU * 7 + __ITER) % list.length];
  const res = req.method === 'GET' ? http.get(req.url, params) : http.post(req.url, req.body, params);
  badResponses.add(res.status !== 200 || res.body !== req.expected);
}

export function handleSummary(data) {
  return { stdout: `\nK6_SUMMARY ${JSON.stringify({ metrics: data.metrics })}\n` };
}
