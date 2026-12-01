import schema from '../schema/config.json' with {type:'json'};

// Interpreter for the small, fixed vocabulary in our own shipped schema, not a
// general schema loader. No URLs, user patterns, code generation or coercion.
export function decoder(document, errorCode) {
 function invalid() { throw new TypeError(errorCode); }
 function decode(node, value) {
  if (node.$ref) return decode(document.$defs[node.$ref.slice(8)], value);
  if (node.anyOf) { // Limited to nullable payload fields in our inventory schema.
    const branch = value === null ? node.anyOf.find(s => s.type === 'null') : node.anyOf.find(s => s.type !== 'null');
    if (!branch) invalid();
    return decode(branch, value);
  }
  if ('const' in node && node.const !== value) invalid();
  if (node.enum && !node.enum.includes(value)) invalid();
  switch (node.type) {
    case 'object': {
      if (value === null || typeof value !== 'object' || ![null,Object.prototype].includes(Object.getPrototypeOf(value))) invalid();
      const keys = Object.keys(value);
      if (keys.some(k => !Object.hasOwn(node.properties,k))) invalid();
      const result = {};
      for (const [key,child] of Object.entries(node.properties)) {
        if (Object.hasOwn(value,key)) result[key] = decode(child,value[key]);
        else if (Object.hasOwn(child,'default')) result[key] = decode(child,child.default);
        else if (node.required?.includes(key)) invalid();
      }
      return Object.freeze(result);
    }
    case 'array':
      if (!Array.isArray(value) || value.length > node.maxItems) invalid();
      return Object.freeze(Array.from(value,item => decode(node.items,item)));
    case 'integer': if (!Number.isSafeInteger(value) || value < node.minimum || value > node.maximum) invalid(); break;
    case 'boolean': if (typeof value !== 'boolean') invalid(); break;
    case 'string':
      if (typeof value !== 'string' || value.length > (node.maxLength ?? 256) || value.length < (node.minLength ?? 1) || !new RegExp(node.pattern,'u').test(value) || value.trim() !== value || /[\u0080-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value)) invalid();
      if (node.format === 'date-time') {
        const ms = Date.parse(value);
        if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value.slice(0,-1)+'.000Z') invalid();
      }
      break;
  }
  return value;
}
 return value => decode(document, value);
}
const configDecoder = decoder(schema, 'INVALID_CONFIG');
export function validateConfig(raw = {}) { return configDecoder(raw); }
