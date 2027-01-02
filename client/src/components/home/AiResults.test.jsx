import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders";
import { installMatchMedia, resetMatchMedia } from "../../test-utils/mockMatchMedia";
import { AI_SEEN_KEY, readSeen } from "../../libs/aiSeen";
import AiResults from "./AiResults";

const run = (over = {}) => ({
  runId: "a1", status: "done", projectId: "p1", projectName: "Summer tomatoes", populationId: 7, lineName: "Green Zebra", kind: "F",
  generation: 2, season: null, year: null, total: 60, scored: 60, failed: 0, finishedAt: "2027-01-02T10:00:00Z", ...over,
});
const waiting = run({ runId: "b2", status: "awaiting_approval", populationId: 8, lineName: "Roma", finishedAt: "2027-01-01T10:00:00Z" });
const gaps = run({ runId: "c3", status: "done_with_errors", populationId: 9, lineName: "Corno", total: 48, scored: 41, failed: 7 });
const failed = run({ runId: "d4", status: "failed", populationId: 10, lineName: "Cherokee" });

const mount = (runs) => renderWithProviders(<AiResults runs={runs} />, { route: "/app" });
const titles = () => screen.getAllByRole("link").map((l) => l.textContent);

beforeEach(() => {
  localStorage.clear();
  installMatchMedia();
});
afterEach(resetMatchMedia);

it("shows nothing without results, also when the server sends no list", () => {
  mount(undefined);
  expect(screen.queryByText("From the AI")).not.toBeInTheDocument();
});

it("lists waiting first, then failed, gaps and ready, each linking to its page", () => {
  mount([run(), gaps, failed, waiting]);
  userEvent.click(screen.getByRole("button", { name: "Show all 4" }));
  expect(titles()[0]).toMatch(/Check the traits.*Roma F2.*Scoring starts after you approve them/);
  expect(titles()[1]).toMatch(/The AI stopped with a problem.*Cherokee F2/);
  expect(titles()[2]).toMatch(/Groups are ready, with gaps.*7 of 48 plants could not be checked/);
  expect(titles()[3]).toMatch(/Groups are ready.*60 of 60 plants scored/);
  expect(screen.getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual([
    "/app/projects/p1/populations/8/ai", "/app/projects/p1/populations/10/ai", "/app/projects/p1/populations/9/groups", "/app/projects/p1/populations/7/groups",
  ]);
});

it("shows three rows until asked for all", () => {
  mount([run(), gaps, failed, waiting]);
  expect(screen.getByText("4 to look at")).toBeInTheDocument();
  expect(screen.getAllByRole("link")).toHaveLength(3);
  userEvent.click(screen.getByRole("button", { name: "Show all 4" }));
  expect(screen.getAllByRole("link")).toHaveLength(4);
});

it("a run where no plant could be checked is a problem, not groups", () => {
  mount([run({ status: "done_with_errors", scored: 0, failed: 60 })]);
  expect(screen.getByRole("link")).toHaveAttribute("href", "/app/projects/p1/populations/7/ai");
  expect(screen.getByText("The AI stopped with a problem")).toBeInTheDocument();
});

it("never shows a stopped or running run", () => {
  mount([run({ status: "cancelled" }), run({ runId: "e5", status: "running" })]);
  expect(screen.queryByText("From the AI")).not.toBeInTheDocument();
});

it("opening a result marks it seen; opening a run that waits for approval does not", () => {
  mount([run(), waiting]);
  userEvent.click(screen.getByRole("link", { name: /Groups are ready/ }));
  userEvent.click(screen.getByRole("link", { name: /Check the traits/ }));
  expect(readSeen()).toEqual(["a1"]);
});

it("hides a row with the X, keeps only its id, and Undo brings it back with focus", async () => {
  mount([waiting, run()]);
  userEvent.click(screen.getByRole("button", { name: "Hide: Check the traits, Roma F2, Summer tomatoes" }));
  expect(screen.queryByText("Check the traits")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "From the AI" })).toHaveFocus();
  expect(localStorage.getItem(AI_SEEN_KEY)).toBe('["b2"]');
  userEvent.click(within(await screen.findByRole("status")).getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(screen.getByRole("link", { name: /Check the traits/ })).toHaveFocus());
  expect(readSeen()).toEqual([]);
});

it("the last row can be hidden and brought back too", async () => {
  mount([run()]);
  userEvent.click(screen.getByRole("button", { name: /^Hide:/ }));
  expect(screen.queryByText("From the AI")).not.toBeInTheDocument();
  userEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(screen.getByRole("link", { name: /Groups are ready/ })).toBeInTheDocument();
});

it("shows names as text", () => {
  mount([run({ lineName: "<img src=x onerror=alert(1)>" })]);
  expect(screen.getByText(/<img src=x/)).toBeInTheDocument();
  expect(document.querySelector("img")).toBeNull();
});
