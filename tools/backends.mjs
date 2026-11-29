// The eight interchangeable backends. Override with BACKENDS="go=http://...,dotnet=http://...".
export const backends = Object.fromEntries(
  (process.env.BACKENDS ?? 'go=http://localhost:8888,nest=http://localhost:3000,dotnet=http://localhost:8082,kotlin=http://localhost:8083,rust=http://localhost:8084,java=http://localhost:8085,php=http://localhost:8086,python=http://localhost:8087')
    .split(',')
    .map((pair) => pair.split('=')),
);

export const defaultTerms = {
  'bank-a': { annualRate: '6', minDownPaymentPercent: '20' },
  'bank-b': { annualRate: '12', minDownPaymentPercent: '30' },
  'bank-c': { annualRate: '14', minDownPaymentPercent: '15' },
};

export async function call(base, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/** Puts every program back to its initial terms, so runs do not depend on each other. */
export async function resetPrograms(base) {
  for (const [id, terms] of Object.entries(defaultTerms)) {
    const { status } = await call(base, 'PATCH', `/api/programs/${id}`, terms);
    if (status !== 200) throw new Error(`${base}: reset of ${id} failed with ${status}`);
  }
}

/** Waits until the backend answers (containers may still be starting), up to 90 s. */
export async function assertUp(name, base) {
  for (let attempt = 0; attempt < 450; attempt++) {
    try {
      if ((await call(base, 'GET', '/api/programs')).status === 200) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`${name} backend is not running at ${base}`);
}
