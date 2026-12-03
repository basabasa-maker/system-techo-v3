// Retired header routes resolve to their retained feature groups. No document migration.
const aliases = Object.freeze({daily:'calendar',weekly:'calendar',sketch:'memo',handwriting:'memo',shopping:'task'});
export function canonicalTab(tab) {
  return Object.hasOwn(aliases,tab) ? aliases[tab] : tab;
}
export function migrateTabOrder(saved) {
  return Array.isArray(saved) ? saved.map(canonicalTab) : [];
}
