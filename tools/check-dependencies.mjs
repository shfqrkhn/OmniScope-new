// Offline check of package.json and the lockfile against assets/DEPENDENCIES.csv.
// Release dates in that file come from the npm registry when a pin changes.
const EXACT = /^\d+\.\d+\.\d+$/;
const MIN_AGE_MS = 14 * 24 * 3600 * 1000;

// Every direct dependency and override, plus everything installed for runtime.
function requiredPackages(pkg, lock) {
  const direct = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.overrides };
  const found = [];
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path) continue;
    const name = path.split('node_modules/').pop();
    if (!entry.dev || (path === `node_modules/${name}` && name in direct)) {
      found.push({ name, version: entry.version, license: entry.license });
    }
  }
  return found;
}

export function checkDependencies(pkg, lock, csv, today) {
  const errors = [];
  // Rows and installed packages are keyed by name@version: a runtime package may be installed twice.
  const rows = new Map(
    csv
      .split(/\r?\n/)
      .slice(1)
      .filter(Boolean)
      .map((line) => {
        const [name, version, licence, released] = line.split(',');
        return [`${name}@${version}`, { licence, released }];
      }),
  );
  const direct = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.overrides };
  for (const [name, spec] of Object.entries(direct)) {
    if (!EXACT.test(spec)) errors.push(`${name}: ${spec} is not an exact version`);
  }

  const wanted = new Set();
  for (const item of requiredPackages(pkg, lock)) {
    const key = `${item.name}@${item.version}`;
    wanted.add(key);
    const row = rows.get(key);
    if (!row) {
      errors.push(`${key}: installed version is not recorded`);
      continue;
    }
    if (row.licence !== item.license) errors.push(`${key}: recorded licence differs from the lockfile`);
    if (item.name in direct && !(Date.parse(today) - Date.parse(row.released) >= MIN_AGE_MS)) {
      errors.push(`${key}: release is younger than 14 days`);
    }
  }
  for (const key of rows.keys()) {
    if (!wanted.has(key)) errors.push(`${key}: recorded but not installed`);
  }
  return errors;
}
