// Area of a field in square metres, shown as m² or hectares.
export const formatArea = (m2) => {
  const n = Number(m2);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= 10000) return `${(n / 10000).toFixed(2)} ha`;
  return `${Math.round(n).toLocaleString("en")} m²`;
};

export const pluralSubFields = (n) => `${n} sub-field${n === 1 ? "" : "s"}`;

// A field is a container when it only holds a boundary; its planting data
// lives on its sub-fields.
export const isContainerField = (field) => field?.parentFieldId == null && field?.plantSpacing == null;

// Fields drawn on a map carry geoVertices; the others are drawn on a plain canvas.
export const hasMap = (field) => field?.geoVertices != null;
