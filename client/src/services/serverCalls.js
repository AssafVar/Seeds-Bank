import axios from "axios";
import { nanoid } from "nanoid";
import { converToCitiesList } from "../libs/cities";
import { connectivity } from "../libs/connectivity";

// Same origin: the API is served under /api by the same host as the app
// (in development the CRA dev server proxies /api, see "proxy" in package.json).
const api = axios.create({
  baseURL: "/api/",
});

const AUTH_ENDPOINTS = ["/users/login", "/users/signup"];

function readStoredSession() {
  try {
    const session = JSON.parse(localStorage.getItem("activeUser"));
    return session && typeof session === "object" ? session : null;
  } catch (e) {
    // Corrupt storage: AuthProvider clears it.
    return null;
  }
}

// Thrown (as a rejected request) instead of calling the server while the login
// has run out. No token means a 401 for sure, and a 401 must not happen here.
export const EXPIRED_SESSION_CODE = "ERR_SESSION_EXPIRED";

// The public pages' own reads: they need no login, so they still work for an expired session.
const PUBLIC_READS = ["/site-content", "/news"];

api.interceptors.request.use((config) => {
  // Foreign: an absolute URL or a protocol-relative one ("//host"). Those never get our token.
  const isOwnServerRequest = !/^(https?:)?\/\//i.test(config.url);
  const session = readStoredSession();
  const token = session?.token ?? null;
  // Expired mode (token gone, id kept for the offline window): no call to our server at all, wherever it
  // comes from. Decided by the session alone, never by the page the person is on (a path can be anything).
  // Only the login itself and the public pages' plain reads go through. The offline routes (Home, Score)
  // work from the phone's own data, so they never need one either.
  const isAuthEndpoint = AUTH_ENDPOINTS.includes(config.url);
  const isPublicRead = String(config.method ?? "get").toLowerCase() === "get" && PUBLIC_READS.includes(config.url);
  if (isOwnServerRequest && session?.expired === true && !isAuthEndpoint && !isPublicRead) {
    return Promise.reject(Object.assign(new Error("Your login has run out."), { code: EXPIRED_SESSION_CODE, config }));
  }
  if (isOwnServerRequest && typeof token === "string" && token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Set `skipAuthRedirect: true` on a request config (the offline sender, the
// bundle download and photo uploads do) to keep a 401 from clearing the session
// and redirecting: the caller decides. A 401 also never clears or redirects when
// the stored session has no token (an expired session inside the 3 day offline
// window): there is nothing to protect, and wiping it would end offline mode.
api.interceptors.response.use(
  (response) => {
    connectivity.reportSuccess();
    return response;
  },
  (error) => {
    if (error.response && error.response.status < 500) {
      // Any real answer, even a 4xx, proves the server is reachable.
      connectivity.reportSuccess();
    } else if (error.code !== "ERR_CANCELED" && error.code !== EXPIRED_SESSION_CODE) {
      // No response, or a 5xx (often a gateway with the server down): suspect.
      connectivity.report("network");
    }
    const isAuthEndpoint = AUTH_ENDPOINTS.includes(error.config?.url);
    const stored = error.response?.status === 401 ? readStoredSession() : null;
    const hadToken = typeof stored?.token === "string" && stored.token !== "" && stored.expired !== true;
    if (error.response?.status === 401 && !isAuthEndpoint && !error.config?.skipAuthRedirect && hadToken) {
      // "/" sends signed-in users to /app, so clear the session first: with no
      // stored user the landing page shows and there is no redirect loop.
      // Only the session key goes; saved offline data is never touched.
      localStorage.removeItem("activeUser");
      window.location.href = "/";
    }
    return Promise.reject(error);
  }
);

export const TOO_MANY_ATTEMPTS_MESSAGE = "Too many attempts, try again in a minute.";

// Extracts a human-readable message from the various error body shapes the
// server can return: a plain string (BadRequest/Unauthorized), a {message}
// object (Conflict), or ASP.NET Core's automatic ValidationProblemDetails
// ({title, errors}) from DataAnnotations validation failures.
export const extractErrorMessage = (err, fallback = "Something went wrong. Please try again.") => {
  if (err?.response?.status === 429) return TOO_MANY_ATTEMPTS_MESSAGE;
  const data = err?.response?.data;
  if (!data) return fallback;
  if (typeof data === "string") return data;
  if (data.message) return data.message;
  if (data.errors) {
    const firstError = Object.values(data.errors)[0];
    return Array.isArray(firstError) ? firstError[0] : data.title || fallback;
  }
  return data.title || fallback;
};

// The server generates the user id on signup; the client never sends one.
export const confirmUser = async (email, password, register) => {
  const results = await api.post(`/users/${register}`, {
    email,
    password,
  });
  return results;
};

export const updateProfile = async (userName) => {
  const response = await api.put("/users/profile", { userName });
  return response.data;
};
// Returns a fresh session ({ token, ... }, same shape as the login response) so
// the caller can replace the stored one. A wrong current password is a 400
// { message }, never a 401. Rethrows so the form can show the server message.
export const changePassword = async (currentPassword, newPassword) => {
  const response = await api.post("/users/password", { currentPassword, newPassword });
  return response.data;
};

// Deletes the signed-in user's own account. 409 bodies carry { message, code }
// ("owns-projects" with projectCount, or "last-admin"). Rethrows.
export const deleteAccount = async (password) => {
  await api.delete("/users/me", { data: { password } });
};

export const getTempDataAPI = async (lat, log) => {
  try {
 const results = await axios.get(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${log}&hourly=temperature_2m,precipitation,vapor_pressure_deficit`
    );
    return results;
  } catch (err) {
    console.log(err);
  }
};

// These two rethrow so callers can show the server message with extractErrorMessage.
export const createNewProject = async (userId, projectName, plantType) => {
  const projectId = nanoid();
  const response = await api.post(`/projects/${userId}`, {
    projectId,
    projectName,
    plantType,
  });
  return response.data;
};

export const getUserProjectsList = async (userId) => {
  const response = await api.get(`/projects/${userId}`);
  return response.data;
};

// ---- Breeding: lines, populations, plants (tech design section 5) ----
// These calls rethrow so callers can show the server message with
// extractErrorMessage and read response.data.field / .code. They never log
// request or response bodies. Query values go through axios `params`; path
// ids go through encodeURIComponent.
const projectPath = (userId, projectId) =>
  `/projects/${encodeURIComponent(userId)}/${encodeURIComponent(projectId)}`;

const cleanParams = (params = {}) =>
  Object.fromEntries(
    Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== "")
  );

// Cross-project summary for the breeder home. Rethrows so the page can show an error and retry.
export const getHomeSummary = async (userId) => {
  const response = await api.get(`/home/${encodeURIComponent(userId)}`);
  return response.data;
};

export const getProjectOverview = async (userId, projectId) => {
  const response = await api.get(projectPath(userId, projectId));
  return response.data;
};

export const getPlants = async (userId, projectId, params = {}) => {
  const response = await api.get(`${projectPath(userId, projectId)}/plants`, {
    params: cleanParams(params),
  });
  return response.data;
};

export const getPlantCounts = async (userId, projectId, params = {}) => {
  const response = await api.get(`${projectPath(userId, projectId)}/plants/counts`, {
    params: cleanParams(params),
  });
  return response.data;
};

export const getPlant = async (userId, projectId, plantId) => {
  const response = await api.get(
    `${projectPath(userId, projectId)}/plants/${encodeURIComponent(plantId)}`
  );
  return response.data;
};

export const previewPlacement = async (userId, projectId, params = {}) => {
  const response = await api.get(`${projectPath(userId, projectId)}/plants/preview`, {
    params: cleanParams(params),
  });
  return response.data;
};

export const createPlants = async (userId, projectId, body) => {
  const response = await api.post(`${projectPath(userId, projectId)}/plants`, body);
  return response.data;
};

export const updatePlantParents = async (userId, projectId, plantId, body) => {
  const response = await api.put(
    `${projectPath(userId, projectId)}/plants/${encodeURIComponent(plantId)}/parents`,
    body
  );
  return response.data;
};

export const deleteProjectPlant = async (userId, projectId, plantId, confirm = false) => {
  const response = await api.delete(
    `${projectPath(userId, projectId)}/plants/${encodeURIComponent(plantId)}`,
    { params: confirm ? { confirm: true } : undefined }
  );
  return response.data;
};

export const createLine = async (userId, projectId, body) => {
  const response = await api.post(`${projectPath(userId, projectId)}/lines`, body);
  return response.data;
};

export const renameLine = async (userId, projectId, lineId, body) => {
  const response = await api.post(
    `${projectPath(userId, projectId)}/lines/${encodeURIComponent(lineId)}/rename`,
    body
  );
  return response.data;
};

export const setLineStable = async (userId, projectId, lineId, isStable) => {
  const response = await api.put(
    `${projectPath(userId, projectId)}/lines/${encodeURIComponent(lineId)}/stable`,
    { isStable }
  );
  return response.data;
};

export const deleteLine = async (userId, projectId, lineId) => {
  await api.delete(`${projectPath(userId, projectId)}/lines/${encodeURIComponent(lineId)}`);
};

export const createPopulation = async (userId, projectId, body) => {
  const response = await api.post(`${projectPath(userId, projectId)}/populations`, body);
  return response.data;
};

export const deletePopulation = async (userId, projectId, populationId) => {
  await api.delete(
    `${projectPath(userId, projectId)}/populations/${encodeURIComponent(populationId)}`
  );
};

export const getFields = async (userId, projectId, page = 1, pageSize = 12) => {
  try {
    const results = await api.get(`/projects/${userId}/${projectId}/fields`, {
      params: { page, pageSize },
    });
    return results.data;
  } catch (err) {
    console.log(err);
  }
};

export const createField = async (userId, projectId, field) => {
  try {
    const response = await api.post(`/projects/${userId}/${projectId}/fields`, field);
    return response.data;
  } catch (err) {
    console.log(err);
  }
};

export const renameField = async (userId, projectId, fieldId, name) => {
  try {
    const response = await api.put(`/projects/${userId}/${projectId}/fields/${fieldId}/name`, { name });
    return response.data;
  } catch (err) {
    console.log(err);
  }
};

// body is { geoVertices } for a map-anchored sub-field or { vertices } for a
// map-less one - the caller picks based on which kind of parent it has.
export const updateFieldGeometry = async (userId, projectId, fieldId, body) => {
  try {
    const response = await api.put(`/projects/${userId}/${projectId}/fields/${fieldId}/geometry`, body);
    return response.data;
  } catch (err) {
    console.log(err);
  }
};

export const updateFieldProperties = async (userId, projectId, fieldId, properties) => {
  try {
    const response = await api.put(`/projects/${userId}/${projectId}/fields/${fieldId}/properties`, properties);
    return response.data;
  } catch (err) {
    console.log(err);
  }
};

export const deleteField = async (userId, projectId, fieldId) => {
  try {
    const response = await api.delete(`/projects/${userId}/${projectId}/fields/${fieldId}`);
    return response.status === 200;
  } catch (err) {
    console.log(err);
    return false;
  }
};

// The season board: top-level fields (with sub-fields) across the user's
// projects, or one project's, plus the fields that need a look. Rethrows.
export const getFieldBoard = async (userId, { projectId, page = 1, pageSize = 20 } = {}) => {
  const response = await api.get(`/users/${encodeURIComponent(userId)}/fields`, {
    params: { projectId: projectId || undefined, page, pageSize },
  });
  return response.data;
};

// The latest work logs across the user's fields (worker name and hours, no
// rate), newest first; limit is 1 to 10. Rethrows.
export const getRecentWorkLogs = async (userId, { projectId, limit = 10 } = {}) => {
  const response = await api.get(`/users/${encodeURIComponent(userId)}/work-logs`, {
    params: { projectId: projectId || undefined, limit },
  });
  return response.data;
};

// One field with its direct sub-fields and the project name. Rethrows so the
// field page can tell "no access" (403/404) from a failed load.
export const getFieldDetail = async (userId, projectId, fieldId) => {
  const response = await api.get(`${projectPath(userId, projectId)}/fields/${encodeURIComponent(fieldId)}`);
  return response.data;
};

// A page of a field's work logs, newest first, with totals over every page.
// includeSubFields adds the logs of the field's direct sub-fields. Rethrows.
export const getFieldWorkLogs = async (userId, projectId, fieldId, { includeSubFields = false, page = 1, pageSize = 20 } = {}) => {
  const response = await api.get(`${projectPath(userId, projectId)}/fields/${encodeURIComponent(fieldId)}/work-logs`, {
    params: { includeSubFields, page, pageSize },
  });
  return response.data;
};

// log is { workerId, workDate, hoursWorked, note? }. Rethrows so the composer
// can show the server's validation message.
export const createFieldWorkLog = async (userId, projectId, fieldId, log) => {
  const response = await api.post(`${projectPath(userId, projectId)}/fields/${encodeURIComponent(fieldId)}/work-logs`, log);
  return response.data;
};

export const deleteFieldWorkLog = async (userId, projectId, fieldId, logId) => {
  try {
    const response = await api.delete(`/projects/${userId}/${projectId}/fields/${fieldId}/work-logs/${logId}`);
    return response.status === 200;
  } catch (err) {
    console.log(err);
    return false;
  }
};

export const getSiteContent = async () => {
  try {
    const results = await api.get("/site-content");
    return results.data;
  } catch (err) {
    console.log(err);
  }
};

export const updateSiteContent = async (content) => {
  try {
    const response = await api.put("/site-content", content);
    return response.status === 200;
  } catch (err) {
    console.log(err);
    return false;
  }
};

export const uploadGalleryImage = async (file, caption) => {
  const formData = new FormData();
  formData.append("file", file);
  if (caption) {
    formData.append("caption", caption);
  }
  try {
    const response = await api.post("/site-content/gallery", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return response.data;
  } catch (err) {
    console.log(err);
  }
};

export const deleteGalleryImage = async (imageId) => {
  try {
    const response = await api.delete(`/site-content/gallery/${imageId}`);
    return response.status === 200;
  } catch (err) {
    console.log(err);
    return false;
  }
};

export const getNews = async () => {
  try {
    const results = await api.get("/news");
    return results.data;
  } catch (err) {
    console.log(err);
  }
};

export const createNewsPost = async (title, body) => {
  try {
    const response = await api.post("/news", { title, body });
    return response.data;
  } catch (err) {
    console.log(err);
  }
};

export const updateNewsPost = async (id, title, body) => {
  try {
    const response = await api.put(`/news/${id}`, { title, body });
    return response.status === 200;
  } catch (err) {
    console.log(err);
    return false;
  }
};

export const deleteNewsPost = async (id) => {
  try {
    const response = await api.delete(`/news/${id}`);
    return response.status === 200;
  } catch (err) {
    console.log(err);
    return false;
  }
};

export const getVegetableVarieties = async () => {
  try {
    const results = await api.get("/vegetable-varieties");
    return results.data;
  } catch (err) {
    console.log(err);
  }
};

export const createVegetableVariety = async (variety) => {
  try {
    const response = await api.post("/vegetable-varieties", variety);
    return response.data;
  } catch (err) {
    console.log(err);
  }
};

export const updateVegetableVariety = async (id, variety) => {
  try {
    const response = await api.put(`/vegetable-varieties/${id}`, variety);
    return response.status === 200;
  } catch (err) {
    console.log(err);
    return false;
  }
};

export const deleteVegetableVariety = async (id) => {
  try {
    const response = await api.delete(`/vegetable-varieties/${id}`);
    return response.status === 200;
  } catch (err) {
    console.log(err);
    return false;
  }
};

export const getWorkers = async () => {
  try {
    const results = await api.get("/workers");
    return results.data;
  } catch (err) {
    console.log(err);
  }
};

export const createWorker = async (worker) => {
  try {
    const response = await api.post("/workers", worker);
    return response.data;
  } catch (err) {
    console.log(err);
  }
};

export const updateWorker = async (id, worker) => {
  try {
    const response = await api.put(`/workers/${id}`, worker);
    return response.status === 200;
  } catch (err) {
    console.log(err);
    return false;
  }
};

export const deleteWorker = async (id) => {
  try {
    const response = await api.delete(`/workers/${id}`);
    return response.status === 200;
  } catch (err) {
    throw err;
  }
};

export const fetchCities = async (city) => {
  if (!city) {
    return [];
  }
  try {
    // The teleport.org city-search API this used to call has gone dark
    // (its domain now just serves a placeholder page). Nominatim's own
    // search endpoint - already used below in getCoords - covers the same
    // "type a place, get suggestions" need.
    const response = await api.get(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city)}&format=jsonv2&addressdetails=1&limit=8`
    );
    return converToCitiesList(response.data);
  } catch (err) {
    console.log(err);
    return [];
  }
}

export const getCoords = async(location) => {
  let country = location.country.indexOf('(') === -1 ?
   location.country :
   location.country.slice(0,location.country.indexOf('('));
  if (country === "UnitedStates"){
    country = "usa";
  };
  const locationinfo = await api.get(`https://nominatim.openstreetmap.org/search?q=${location.city}+${location.state}+${country}&format=json`);
  if (locationinfo.data.length !== 0){
    const {lat, lon} = locationinfo.data[0];
    return {lat,lon};
  }else{
    const locationinfo2 = await api.get(`https://nominatim.openstreetmap.org/search?q=${location.state}+${country}&format=json`);
    if (locationinfo2.data.length !== 0){
      const {lat, lon} = locationinfo2.data[0];
      return {lat,lon};
    }else{
      const final = await api.get(`https://nominatim.openstreetmap.org/search?q=${country}&format=json`);
      const {lat, lon} = final.data[0];
      return {lat,lon};
    }
  }
}
// ---- AI help (step 9) ----
// Online only: nothing here is cached, queued or kept in the offline store.
// 200 { enabled, reachable, consent, consentVersion, requiredVersion, dailyLimit, usedToday, resetsAt }.
// `enabled` false means the server has AI switched off.
export const getAiStatus = async () => {
  const response = await api.get("/ai/status");
  return response.data;
};

// Agree (true) or withdraw (false). `version` must be the status' requiredVersion; 409 code
// consent_version means the notice changed (read the status again), 503 ai_unavailable means AI is off.
// Returns the new status. Withdrawing also cancels the caller's waiting AI runs on the server.
export const setAiConsent = async (agreed, version) => {
  const response = await api.put("/users/ai-consent", { agreed, version });
  return response.data;
};

// -- Population AI runs (step 9, C3): propose traits, approve them, score again. Online only. --
// Errors: response.data.{message,field,code}; the UI shows fixed copy chosen by `code`, never the server text.
const aiPopulationPath = (userId, projectId, populationId) => `${projectPath(userId, projectId)}/populations/${encodeURIComponent(populationId)}/ai`;

// body: { notifyByEmail }. 202 the queued AiRunDto. 403 ai_consent_required, 409 no_photos / run_active,
// 429 queue_full / daily_propose_limit (Retry-After header), 503 ai_unavailable.
export const startAiProposal = async (userId, projectId, populationId, { notifyByEmail = false } = {}) => {
  const response = await api.post(`${aiPopulationPath(userId, projectId, populationId)}/proposals`, { notifyByEmail: Boolean(notifyByEmail) });
  return response.data;
};

// The newest proposal or score run of the population, or null when it never had one (204).
export const getLatestPopulationAiRun = async (userId, projectId, populationId) => {
  const response = await api.get(`${aiPopulationPath(userId, projectId, populationId)}/runs/latest`);
  return response.status === 204 || !response.data ? null : response.data;
};

// Score the population again with traits that already exist. body: { traitIds, notifyByEmail }. 202 AiRunDto.
export const startAiScoring = async (userId, projectId, populationId, { traitIds, notifyByEmail = false }) => {
  const response = await api.post(`${aiPopulationPath(userId, projectId, populationId)}/scoring`, { traitIds, notifyByEmail: Boolean(notifyByEmail) });
  return response.data;
};

// getAiRun, cancelAiRun and retryAiRun (shared with the plant sheet) are defined in the plant block below.

// body: { traits: [{ key, name, type, howToJudge, options: [{ label, note }], existingTraitId }], notifyByEmail }.
// 201 { scoreRun, traitIds }. 409 not_awaiting_approval / name_taken (field "traits[i].name": nothing was added).
export const approveAiProposal = async (userId, projectId, runId, { traits, notifyByEmail = false }) => {
  const response = await api.post(`${projectPath(userId, projectId)}/ai/runs/${encodeURIComponent(runId)}/approve`, { traits, notifyByEmail: Boolean(notifyByEmail) });
  return response.data;
};

// Counts only: the groups answer of the population (default traits) carries totalPlants and withPhotos.
export const getPopulationPhotoCounts = async (userId, projectId, populationId) => {
  const response = await api.get(`${projectPath(userId, projectId)}/populations/${encodeURIComponent(populationId)}/groups`);
  const { totalPlants, withPhotos } = response.data ?? {};
  return { totalPlants, withPhotos };
};

// The groups of the population by up to 6 AI traits (null: the server's default ones): { traits, traitIds, groups,
// truncated, unsure, totalPlants, withPhotos, scoring }. 400 or 404 with a code: a trait cannot be used any more.
export const getPopulationGroups = async (userId, projectId, populationId, traitIds = null) => {
  const response = await api.get(`${projectPath(userId, projectId)}/populations/${encodeURIComponent(populationId)}/groups`, {
    params: cleanParams({ traitIds: traitIds?.join(",") }),
  });
  return response.data;
};

// The plants of one group: { items, page, pageSize, totalCount }. `key` is the group's key, sent back unchanged with
// the traits it was made by. pageSize at most 100.
export const getGroupPlants = async (userId, projectId, populationId, { traitIds, key, page = 1, pageSize = 25 }) => {
  const response = await api.get(`${projectPath(userId, projectId)}/populations/${encodeURIComponent(populationId)}/groups/plants`, {
    params: cleanParams({ traitIds: traitIds.join(","), key, page, pageSize }),
  });
  return response.data;
};

// ---- Breeding: traits ----
// Rethrow so callers can read response.data.{message,field,code}.
export const getProjectTraits = async (userId, projectId, { includeArchived = false } = {}) => {
  const response = await api.get(`${projectPath(userId, projectId)}/traits`, {
    params: { includeArchived },
  });
  return response.data;
};

export const createTrait = async (userId, projectId, body) => {
  const response = await api.post(`${projectPath(userId, projectId)}/traits`, body);
  return response.data;
};

// A full replace: send every field you want to keep. See the trait API notes.
export const updateTrait = async (userId, projectId, traitId, body) => {
  const response = await api.put(`${projectPath(userId, projectId)}/traits/${encodeURIComponent(traitId)}`, body);
  return response.data;
};

// Without confirm, a trait that has observations answers 409 has_observations.
export const deleteTrait = async (userId, projectId, traitId, { confirm = false } = {}) => {
  const response = await api.delete(`${projectPath(userId, projectId)}/traits/${encodeURIComponent(traitId)}`, {
    params: confirm ? { confirm: true } : undefined,
  });
  return response.data;
};

// ---- Breeding: observations ----
// Rethrow so callers can read response.data.{message,field,code}. A body-less
// 404 means the plant, trait or observation no longer exists.
const observationsPath = (userId, projectId, plantId) =>
  `${projectPath(userId, projectId)}/plants/${encodeURIComponent(plantId)}/observations`;

// Newest first. Returns { items, page, pageSize, totalCount }.
export const getObservations = async (userId, projectId, plantId, { traitId, page = 1, pageSize = 10 } = {}) => {
  const response = await api.get(observationsPath(userId, projectId, plantId), {
    params: cleanParams({ traitId, page, pageSize }),
  });
  return response.data;
};

// `items`: [{ traitId, value | optionId, observedOn?, note?, source? }], all or none.
// `options.skipAuthRedirect`: the phone-first save sends with this so a 401 in the
// middle of a session keeps the screen (the value is already on the phone).
export const createObservations = async (userId, projectId, plantId, { items }, options = {}) => {
  const url = observationsPath(userId, projectId, plantId);
  const response = options.skipAuthRedirect ? await api.post(url, { items }, { skipAuthRedirect: true }) : await api.post(url, { items });
  return response.data;
};

// ---- Offline: sync and bundles ----
// Both skip the 401 redirect: the caller decides what a 401 means ("Sign in to send").
// The URL is built from the ids passed in (the queue item's own userId and projectId).

// Up to 100 items. Item = { clientId, plantId, traitId, value | optionId, observedOn, note,
// source, recordedAt }. Returns { results: [{ clientId, status: "created" | "replayed" |
// "rejected", ... }] } in the same order.
export const syncObservations = async (userId, projectId, items) => {
  const response = await api.post(`${projectPath(userId, projectId)}/offline/observations/sync`, { items }, { skipAuthRedirect: true, timeout: 30000 });
  return response.data;
};

// One page of the data needed to score a population with no signal.
export const getOfflineBundle = async (userId, projectId, populationId, { page = 1, pageSize = 500 } = {}) => {
  const response = await api.get(`${projectPath(userId, projectId)}/offline/populations/${encodeURIComponent(populationId)}/bundle`, {
    params: cleanParams({ page, pageSize }),
    skipAuthRedirect: true,
  });
  return response.data;
};

// Replaces value, date and note; the trait stays. A null note clears it.
export const updateObservation = async (userId, projectId, plantId, observationId, body) => {
  const response = await api.put(`${observationsPath(userId, projectId, plantId)}/${encodeURIComponent(observationId)}`, body);
  return response.data;
};

export const deleteObservation = async (userId, projectId, plantId, observationId) => {
  await api.delete(`${observationsPath(userId, projectId, plantId)}/${encodeURIComponent(observationId)}`);
};

// ---- AI help: suggestions for one plant (step 9, C2) ----
// Online only: none of these is cached, queued or kept in the offline store. Errors carry {message, field, code}:
// 403 ai_consent_required, 409 no_photos / run_active / nothing_to_retry, 429 queue_full, 503 ai_unavailable.
const plantAiPath = (userId, projectId, plantId) => `${projectPath(userId, projectId)}/plants/${encodeURIComponent(plantId)}/ai`;

// Queue the plant for the AI. `traitIds` left out means every trait that lets the AI suggest. 202 the run.
export const startPlantSuggestions = async (userId, projectId, plantId, traitIds) => {
  const response = await api.post(`${plantAiPath(userId, projectId, plantId)}/suggestions`, traitIds?.length ? { traitIds } : {});
  return response.data;
};

// The plant's newest run, or null when it never had one (204).
export const getLatestPlantAiRun = async (userId, projectId, plantId) => {
  const response = await api.get(`${plantAiPath(userId, projectId, plantId)}/runs/latest`);
  return response.status === 204 || !response.data ? null : response.data;
};

export const getAiRun = async (userId, projectId, runId) => {
  const response = await api.get(`${projectPath(userId, projectId)}/ai/runs/${encodeURIComponent(runId)}`);
  return response.data;
};

// 204. Suggestions already written stay (they are still not confirmed).
export const cancelAiRun = async (userId, projectId, runId) => {
  await api.post(`${projectPath(userId, projectId)}/ai/runs/${encodeURIComponent(runId)}/cancel`);
};

// 202 the run, queued again.
export const retryAiRun = async (userId, projectId, runId) => {
  const response = await api.post(`${projectPath(userId, projectId)}/ai/runs/${encodeURIComponent(runId)}/retry-failed`);
  return response.data;
};

// Accept an AI suggestion as it is (no body) or with the breeder's own value: { optionId } or { value }.
export const confirmObservation = async (userId, projectId, plantId, observationId, body = {}) => {
  const response = await api.post(`${observationsPath(userId, projectId, plantId)}/${encodeURIComponent(observationId)}/confirm`, body);
  return response.data;
};

// ---- Breeding: selection (targets, ranking, decisions) ----
// Rethrow so callers can read response.data.{message,field,code}. A body-less
// 404 means the project, population, trait or plant no longer exists; 409
// plant_not_in_population means the plant moved to another population.
const selectionPath = (userId, projectId, populationId) =>
  `${projectPath(userId, projectId)}/populations/${encodeURIComponent(populationId)}`;

// A full replace of the trait's target: { weight (0-5), desiredOptionId?,
// cutMin?, cutMax?, cutOptionId?, cutBool? }. Returns the trait.
export const setTraitTarget = async (userId, projectId, traitId, body) => {
  const response = await api.put(`${projectPath(userId, projectId)}/traits/${encodeURIComponent(traitId)}/target`, body);
  return response.data;
};

// list: ranked | cut. decision: any | keep | maybe | discard | undecided | review
// (decided plants whose ranking changed since). sort: rank | tag. pageSize is
// capped at 500. includeOrder adds rankedPlantIds (every ranked plant id in rank
// order, unpaged). Rate limited (429).
export const getPopulationRanking = async (
  userId, projectId, populationId,
  { page = 1, pageSize = 50, list, decision, sort, includeOrder } = {},
) => {
  const response = await api.get(`${selectionPath(userId, projectId, populationId)}/ranking`, {
    params: cleanParams({ page, pageSize, list, decision, sort, includeOrder }),
  });
  return response.data;
};

// Replaces the plant's decision: { decision: keep | maybe | discard, note? }.
// Sending the same decision again marks it as reviewed. Returns { plantId, decision, note, decidedAt }.
export const putDecision = async (userId, projectId, populationId, plantId, body) => {
  const response = await api.put(`${selectionPath(userId, projectId, populationId)}/decisions/${encodeURIComponent(plantId)}`, body);
  return response.data;
};

// Safe to repeat: clearing a plant without a decision is fine.
export const deleteDecision = async (userId, projectId, populationId, plantId) => {
  await api.delete(`${selectionPath(userId, projectId, populationId)}/decisions/${encodeURIComponent(plantId)}`);
};

// `items`: [{ plantId, decision | null }] (null clears), 1 to 1000, all or none.
// Existing notes stay. Returns { saved, cleared }. Rate limited (429).
export const bulkDecisions = async (userId, projectId, populationId, { items }) => {
  const response = await api.post(`${selectionPath(userId, projectId, populationId)}/decisions/bulk`, { items });
  return response.data;
};

// The plants decided "keep": { items: [{ plantId, tag, note, decidedAt }], page, pageSize, totalCount }.
export const getKeptPlants = async (userId, projectId, populationId, { page = 1, pageSize = 50 } = {}) => {
  const response = await api.get(`${selectionPath(userId, projectId, populationId)}/kept`, {
    params: cleanParams({ page, pageSize }),
  });
  return response.data;
};

// ---- Breeding: seeds (Mark selfed, Inventory, harvests) ----
// Rethrow; callers read response.data.{message,field,code,plantIds} with
// describeSeedError. Writes are rate limited (429).

// Body: { plantIds, pollinatedOn, clientBatchId, allowRepeat, expectKeepInPopulationId }.
// 201 is created, 200 with replayed: true is a retry of the same request; both resolve.
// Returns { batchId, replayed, pollinations }.
export const selfBatch = async (userId, projectId, body) => {
  const response = await api.post(`${projectPath(userId, projectId)}/pollinations/self-batch`, body);
  return response.data;
};

// Body: { fatherPlantId, motherPlantIds, alsoReverse, pollinatedOn, clientBatchId, allowRepeat,
// expectKeepInPopulationId } (the population the MOTHERS were kept in). 201 created, 200 with
// replayed: true for a retry; both resolve. Returns { batchId, replayed, pollinations } (forward rows
// first, then the reverse rows). Errors: 400 self_cross / parent_not_found / invalid_input /
// quota_exceeded, 409 not_kept (plantIds), already_crossed (pairs: [{ motherPlantId, motherTag,
// fatherPlantId, fatherTag, lastPollinatedOn, times }], at most 50; resend with allowRepeat: true),
// batch_mismatch. A 409 saves nothing, so the same clientBatchId can be sent again. Undo with undoSelfBatch.
export const crossBatch = async (userId, projectId, body) => {
  const response = await api.post(`${projectPath(userId, projectId)}/pollinations/cross-batch`, body);
  return response.data;
};

// Body: { fatherPlantId, motherPlantIds, alsoReverse }. Read only: returns
// { items: [{ motherPlantId, fatherPlantId, direction: "forward"|"reverse", becomes }] }.
export const crossPreview = async (userId, projectId, body) => {
  const response = await api.post(`${projectPath(userId, projectId)}/pollinations/cross-preview`, body);
  return response.data;
};

// Plants kept in their own population anywhere in the project. params: q, populationId, page,
// pageSize (max 100). Returns { items: [{ plantId, tag, populationId, populationName, lineName,
// label, note, crossedAsFatherCount }], totalCount, page, pageSize, totalPages }.
export const getFatherCandidates = async (userId, projectId, { q, populationId, page = 1, pageSize = 25 } = {}) => {
  const response = await api.get(`${projectPath(userId, projectId)}/pollinations/father-candidates`, {
    params: cleanParams({ q, populationId, page, pageSize }),
  });
  return response.data;
};

// 204 undone. 404 nothing there. 409 has_lots once seed was recorded.
export const undoSelfBatch = async (userId, projectId, batchId) => {
  await api.delete(`${projectPath(userId, projectId)}/pollinations/batches/${encodeURIComponent(batchId)}`);
};

// params: page, pageSize (max 500), q, status (all|hasSeed|empty|countLater|notHarvested|toCount),
// plantId, pollinationId, sort (harvest|remaining|parent|created).
// Returns { items, totalCount, page, pageSize, totalPages }.
export const getSeedLots = async (userId, projectId, { page = 1, pageSize = 25, q, status, plantId, pollinationId, sort } = {}) => {
  const response = await api.get(`${projectPath(userId, projectId)}/seed-lots`, {
    params: cleanParams({ page, pageSize, q, status, plantId, pollinationId, sort }),
  });
  return response.data;
};

export const getSeedLot = async (userId, projectId, lotId) => {
  const response = await api.get(`${projectPath(userId, projectId)}/seed-lots/${encodeURIComponent(lotId)}`);
  return response.data;
};

// Adds a lot to a pollination: { harvestedOn?, seedCount?, storage?, note? }. Returns the row.
export const addSeedLot = async (userId, projectId, pollinationId, body) => {
  const response = await api.post(`${projectPath(userId, projectId)}/pollinations/${encodeURIComponent(pollinationId)}/lots`, body);
  return response.data;
};

// A full replace: { harvestedOn, seedCount, storage, note, version }. Returns the row.
export const updateSeedLot = async (userId, projectId, lotId, body) => {
  const response = await api.put(`${projectPath(userId, projectId)}/seed-lots/${encodeURIComponent(lotId)}`, body);
  return response.data;
};

// 204. 409 has_sowings. 404.
export const deleteSeedLot = async (userId, projectId, lotId) => {
  await api.delete(`${projectPath(userId, projectId)}/seed-lots/${encodeURIComponent(lotId)}`);
};

// { pollinatedOn, note, version }. Returns the pollination.
export const updatePollination = async (userId, projectId, pollinationId, body) => {
  const response = await api.put(`${projectPath(userId, projectId)}/pollinations/${encodeURIComponent(pollinationId)}`, body);
  return response.data;
};

// Only for a pollination with no lot (no query string). 409 has_lots, has_sowings; 404.
export const deletePollination = async (userId, projectId, pollinationId) => {
  await api.delete(`${projectPath(userId, projectId)}/pollinations/${encodeURIComponent(pollinationId)}`);
};

// ---- Breeding: Harvest day counts, sowing and its undo ----
// All of these rethrow; read the failure with describeSeedError. Counts, preview, sow
// and undo share one heavy rate budget (429).

// Body items: each has exactly one of { lotId, version } or { pollinationId }, plus seedCount
// and optional harvestedOn. All or nothing. Returns { items: SeedLotDto[] } in request order.
export const setSeedCounts = async (userId, projectId, items) => {
  const response = await api.post(`${projectPath(userId, projectId)}/seed-lots/counts`, { items });
  return response.data;
};

// plan: { items: [{ lotId, quantity }], sownOn?, season, year?, fieldId?, lineId?, startNewLine, newLineName? }.
// Returns { total, items, groups }.
export const getSowingPreview = async (userId, projectId, plan) => {
  const response = await api.post(`${projectPath(userId, projectId)}/sowings/preview`, plan);
  return response.data;
};

// plan + clientRequestId. 201 is new, 200 with replayed: true is a retry; both resolve to the sowing.
export const sow = async (userId, projectId, body) => {
  const response = await api.post(`${projectPath(userId, projectId)}/sowings`, body);
  return response.data;
};

export const getSowing = async (userId, projectId, sowingId) => {
  const response = await api.get(`${projectPath(userId, projectId)}/sowings/${encodeURIComponent(sowingId)}`);
  return response.data;
};

// 204. 404 not there or already undone. 409 undo_blocked.
export const undoSowing = async (userId, projectId, sowingId) => {
  await api.delete(`${projectPath(userId, projectId)}/sowings/${encodeURIComponent(sowingId)}`);
};

// params: page, pageSize. Returns { items: [{ sowingId, sownOn, quantity, total, populations, createdAt }], totalCount, ... }.
export const getLotSowings = async (userId, projectId, lotId, { page = 1, pageSize = 25 } = {}) => {
  const response = await api.get(`${projectPath(userId, projectId)}/seed-lots/${encodeURIComponent(lotId)}/sowings`, {
    params: cleanParams({ page, pageSize }),
  });
  return response.data;
};

// ---- Breeding: plant photos ----
// Rethrow so callers can read response.data.{message,field,code} and the
// Retry-After header. A body-less 404 means the plant or photo is gone. Links in
// answers (url, thumbUrl) last 60 seconds: never store them.
const photosPath = (userId, projectId, plantId) =>
  `${projectPath(userId, projectId)}/plants/${encodeURIComponent(plantId)}/photos`;

// At most 5 photos, oldest first (the first is the cover).
export const getPlantPhotos = async (userId, projectId, plantId) => {
  const response = await api.get(photosPath(userId, projectId, plantId));
  return response.data;
};

// Fresh links for one photo.
export const getPlantPhoto = async (userId, projectId, plantId, photoId) => {
  const response = await api.get(`${photosPath(userId, projectId, plantId)}/${encodeURIComponent(photoId)}`);
  return response.data;
};

// Multipart. The client chooses photoId, so a retry with the same id is safe
// (200 with the stored photo instead of 201). onUploadProgress gets axios events.
export const uploadPlantPhoto = async (userId, projectId, plantId, { photoId, file, takenOn, caption, traitId }, { onUploadProgress, signal, skipAuthRedirect } = {}) => {
  const form = new FormData();
  form.append("file", file, "photo.jpg");
  form.append("photoId", photoId);
  if (takenOn) form.append("takenOn", takenOn);
  if (caption) form.append("caption", caption);
  if (traitId !== undefined && traitId !== null) form.append("traitId", String(traitId));
  const response = await api.post(photosPath(userId, projectId, plantId), form, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 120000,
    onUploadProgress,
    signal,
    ...(skipAuthRedirect ? { skipAuthRedirect: true } : {}),
  });
  return response.data;
};

// A full replace of { takenOn: "YYYY-MM-DD", caption, traitId }; a null traitId unlinks.
export const updatePlantPhoto = async (userId, projectId, plantId, photoId, body) => {
  const response = await api.put(`${photosPath(userId, projectId, plantId)}/${encodeURIComponent(photoId)}`, body);
  return response.data;
};

export const deletePlantPhoto = async (userId, projectId, plantId, photoId) => {
  await api.delete(`${photosPath(userId, projectId, plantId)}/${encodeURIComponent(photoId)}`);
};

// Links for 1-60 photos of the project at once. size: "thumb" | "display".
// Returns { items: [{ photoId, url, expiresAt }] }; an id that is not in the project is left out.
export const getPhotoUrls = async (userId, projectId, { photoIds, size }) => {
  const response = await api.post(`${projectPath(userId, projectId)}/photos/urls`, { photoIds, size });
  return response.data;
};
