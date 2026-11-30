// Shared fixtures for the field notebook tests.
export const makeLog = (over = {}) => ({
  id: 1,
  fieldId: 91,
  fieldName: "A",
  workerId: 7,
  workerName: "Dana Levi",
  workDate: "2026-06-02T00:00:00",
  hoursWorked: 3,
  hourlyRateAtEntry: 20,
  cost: 60,
  note: "Tied the second row",
  createdAt: "2026-06-02T10:00:00",
  ...over,
});

export const makePage = (items, over = {}) => ({
  items,
  totalCount: items.length,
  page: 1,
  pageSize: 20,
  totalPages: 1,
  totalHours: items.reduce((n, l) => n + l.hoursWorked, 0),
  totalCost: items.reduce((n, l) => n + l.cost, 0),
  ...over,
});

export const workers = [
  { id: 7, name: "Dana Levi", role: "Foreman", hourlyRate: 20 },
  { id: 8, name: "Omar K", role: "Picker", hourlyRate: 15 },
];

export const containerField = {
  id: 9,
  name: "North-2",
  parentFieldId: null,
  plantSpacing: null,
  area: 4200,
  vertices: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }],
  geoVertices: [{ lat: 1, lng: 2 }, { lat: 1, lng: 3 }, { lat: 2, lng: 3 }],
};
export const subA = { id: 91, name: "A", variety: "Cherry", parentFieldId: 9, plantSpacing: 0.3, status: "growing", totalCapacity: 20, sowingDate: "2026-03-10T00:00:00", harvestDate: "2026-07-20T00:00:00", vertices: [{ x: 2, y: 2 }, { x: 10, y: 2 }, { x: 10, y: 8 }] };
export const subB = { id: 92, name: "B", variety: null, parentFieldId: 9, plantSpacing: 0.3, status: "sown", totalCapacity: 10, vertices: [] };
