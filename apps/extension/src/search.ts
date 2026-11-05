import { expandSearch, normalizeSearch } from '../../../packages/catalog/src/search-relations.js';
// Interpret our own bounded FTS expression as a predicate; no SQL or eval in the browser.
function expressionPredicate(expression: string): (words: string[]) => boolean {
  const tokens = expression.match(/"[^"]+"\*|AND|OR|\(|\)/g) ?? [];
  let position = 0;
  const atom = (): ((words: string[]) => boolean) => {
    if (tokens[position] === '(') {
      position++;
      const value = or();
      position++;
      return value;
    }
    const token = tokens[position++]?.replace(/^"|"\*$/g, '') ?? '';
    return (words) => !!token && words.some((word) => word.startsWith(token));
  };
  const and = (): ((words: string[]) => boolean) => {
    let left = atom();
    while (tokens[position] === 'AND') {
      position++;
      const first = left,
        right = atom();
      left = (words) => first(words) && right(words);
    }
    return left;
  };
  const or = (): ((words: string[]) => boolean) => {
    let left = and();
    while (tokens[position] === 'OR') {
      position++;
      const first = left,
        right = and();
      left = (words) => first(words) || right(words);
    }
    return left;
  };
  return expression ? or() : () => true;
}
export function searchMatcher(value: string) {
  const query = normalizeSearch(value),
    terms = query.split(' ').filter(Boolean),
    expansion = expandSearch(value),
    matches = expansion ? expressionPredicate(expansion.expression) : () => false;
  return {
    terms: expansion?.terms ?? [],
    match(name: string, group: string, category: string) {
      const normalized = normalizeSearch(name + ' ' + group);
      if (terms.every((term) => normalized.includes(term))) return 'direct';
      if (
        expansion &&
        (!expansion.category || expansion.category === category) &&
        matches(normalized.split(' '))
      )
        return 'related';
      return false;
    },
  };
}
