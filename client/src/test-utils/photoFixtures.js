// A saved photo as the server answers it, and the shape of the mocked photo calls.
export const farFuture = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

export const photo = (n = 1, over = {}) => ({
  photoId: `00000000-0000-4000-8000-00000000000${n}`,
  plantId: "pl-1",
  takenOn: "2026-09-12",
  caption: null,
  traitId: null,
  width: 1600,
  height: 1200,
  bytes: 380 * 1024,
  createdAt: `2026-09-12T09:4${n}:00Z`,
  url: `https://store/display-${n}`,
  thumbUrl: `https://store/thumb-${n}`,
  urlExpiresAt: farFuture(),
  ...over,
});

export const photos = (count) => Array.from({ length: count }, (_, i) => photo(i + 1));

export const urlsAnswer = (ids) => ({ items: ids.map((photoId) => ({ photoId, url: `https://store/${photoId}`, expiresAt: farFuture() })) });

export const apiError = (status, data, headers = {}) => ({ response: { status, data, headers } });
