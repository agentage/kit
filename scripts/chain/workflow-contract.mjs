// The part of a reusable workflow that a caller depends on. The runner has no YAML library here.
const LINE = /^( *)([\w-]+):(?: +([^{[|>&*].*))?$/;

// Each `key: value` line under its path ("on.workflow_call.inputs.x.type"); any other line throws.
const contractOf = (text) => {
  const found = new Map();
  let parents = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    if (/^\S/.test(line)) parents = [];
    if (parents.length === 0 && !/^(on|permissions):/.test(line)) continue;
    const [, { length: indent } = '', key, value = ''] = LINE.exec(line) ?? [];
    if (!key) throw new Error(`cannot read the line "${line.trim()}"`);
    parents = [...parents.filter((parent) => parent.indent < indent), { indent, key }];
    found.set(parents.map((parent) => parent.key).join('.'), value);
  }
  if (!found.has('on.workflow_call')) throw new Error('no on.workflow_call block');
  return found;
};

const isDescription = (path) => /^on\.workflow_call\.\w+\.[\w-]+\.description$/.test(path);
const parentOf = (path) => path.slice(0, path.lastIndexOf('.'));

// Why a caller cannot take the new file unread; empty when only optional inputs were added.
export const contractBreaks = (oldText, newText) => {
  try {
    const [before, after] = [contractOf(oldText), contractOf(newText)];
    const lost = [...before.keys()].filter((path) => !after.has(path));
    const added = [...after.keys()].filter((path) => !before.has(path));
    const changed = [...before.keys()].filter(
      (path) => after.has(path) && after.get(path) !== before.get(path) && !isDescription(path)
    );
    return [
      ...lost.filter((path) => !lost.includes(parentOf(path))).map((path) => `${path} was removed`),
      ...changed.map((path) => `${path} changed to "${after.get(path)}"`),
      ...added
        .filter((path) => /^permissions/.test(path) || /\.required$/.test(path))
        .filter((path) => after.get(path) !== 'false')
        .map((path) => `${path} is new: "${after.get(path)}"`),
    ];
  } catch (error) {
    return [`the contract was not compared: ${error.message}`];
  }
};
