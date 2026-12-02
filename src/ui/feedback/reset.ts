/** Clears the build from the URL and reloads: back to the defaults. */
export function resetBuild(): void {
  const url = new URL(location.href);
  url.hash = "";
  url.searchParams.delete("__crash");
  const sameDocument = url.search === location.search;
  location.replace(url.href);
  if (sameDocument) location.reload(); // only the hash changed: replace() would not reload by itself
}
