import React from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { deleteField, getFieldDetail, renameField } from "../../services/serverCalls.js";
import { installMatchMedia, resetMatchMedia, setViewport } from "../../test-utils/mockMatchMedia";
import FieldPage from "./FieldPage.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getFieldDetail", "renameField", "deleteField"])
);
// The tabs have their own tests (the map one pulls in Leaflet).
jest.mock("../../components/fields/FieldJournalTab.jsx", () => (props) => (
  <div>journal-tab sub={String(props.selectedSubId)} field={props.field.id}</div>
));
jest.mock("../../components/fields/FieldMapTab.jsx", () => () => <div>map-tab</div>);
jest.mock("../../components/fields/FieldDataTab.jsx", () => () => <div>data-tab</div>);

const authValue = buildAuthValue({ activeUser: { userId: "u1", token: "t" } });

const container = { id: 9, name: "North-2", parentFieldId: null, plantSpacing: null, area: 4200, geoVertices: [{ lat: 1, lng: 2 }] };
const subA = { id: 91, name: "A", parentFieldId: 9, plantSpacing: 0.3, status: "growing", area: 100 };
const subB = { id: 92, name: "B", parentFieldId: 9, plantSpacing: 0.3, status: "sown", area: 100 };
const detail = (over = {}) => ({ projectName: "Tomatoes", field: container, subFields: [subA, subB], ...over });

function Where() {
  const loc = useLocation();
  return (
    <>
      <div data-testid="where">{loc.pathname + loc.search}</div>
      <div data-testid="state">{JSON.stringify(loc.state)}</div>
    </>
  );
}

function renderPage(route = "/app/projects/5/fields/9") {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/app/projects/:projectId/fields/:fieldId" element={<FieldPage />} />
        <Route path="/app/projects/:projectId/fields" element={<div>fields-list</div>} />
      </Routes>
      <Where />
    </>,
    { authValue, route }
  );
}

beforeEach(() => jest.resetAllMocks());

describe("FieldPage", () => {
  it("shows a loading state, then the header and the journal tab", async () => {
    getFieldDetail.mockResolvedValue(detail());
    renderPage();
    expect(screen.getByRole("status", { name: "Loading field" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 1, name: "North-2" })).toBeInTheDocument();
    expect(getFieldDetail).toHaveBeenCalledWith("u1", "5", "9");
    expect(screen.getByText("Tomatoes · 4,200 m² · 2 sub-fields")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Journal", selected: true })).toBeInTheDocument();
    expect(screen.getByText(/journal-tab/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fields" })).toHaveAttribute("href", "/app/projects/5/fields");
  });

  it("shows the roll-up status of a container", async () => {
    getFieldDetail.mockResolvedValue(detail());
    renderPage();
    await screen.findByRole("heading", { name: "North-2" });
    expect(screen.getByText("Growing")).toBeInTheDocument();
  });

  it("shows an error with Retry for a failed load, and loads again", async () => {
    getFieldDetail.mockRejectedValueOnce({ response: { status: 500 } }).mockResolvedValueOnce(detail());
    renderPage();
    expect(await screen.findByText(/Could not load this field/)).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "North-2" })).toBeInTheDocument();
  });

  it.each([403, 404])("shows a no-access message for a %s, without echoing the server", async (status) => {
    getFieldDetail.mockRejectedValue({ response: { status, data: { message: "<b>secret</b>" } } });
    renderPage();
    expect(await screen.findByText("You do not have access to this field.")).toBeInTheDocument();
    expect(screen.queryByText(/secret/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to fields" })).toHaveAttribute("href", "/app/projects/5/fields");
  });

  it("switches tabs through the URL and ignores a bad ?tab= value", async () => {
    getFieldDetail.mockResolvedValue(detail());
    renderPage("/app/projects/5/fields/9?tab=nonsense");
    await screen.findByRole("heading", { name: "North-2" });
    expect(screen.getByRole("tab", { name: "Journal", selected: true })).toBeInTheDocument();
    userEvent.click(screen.getByRole("tab", { name: "Map" }));
    expect(screen.getByText("map-tab")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("?tab=map");
    userEvent.click(screen.getByRole("tab", { name: "Season & data" }));
    expect(screen.getByText("data-tab")).toBeInTheDocument();
    userEvent.click(screen.getByRole("tab", { name: "Journal" }));
    expect(screen.getByTestId("where")).not.toHaveTextContent("tab=");
  });

  it("opens straight on the tab named in the URL", async () => {
    getFieldDetail.mockResolvedValue(detail());
    renderPage("/app/projects/5/fields/9?tab=data");
    expect(await screen.findByText("data-tab")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Season & data", selected: true })).toBeInTheDocument();
  });

  it("calls the map tab Layout for a field drawn without a map", async () => {
    getFieldDetail.mockResolvedValue(detail({ field: { ...container, geoVertices: null } }));
    renderPage();
    expect(await screen.findByRole("tab", { name: "Layout" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Map" })).not.toBeInTheDocument();
  });

  it("selects a sub-field from ?sub= and ignores an id that is not a sub-field", async () => {
    getFieldDetail.mockResolvedValue(detail());
    const view = renderPage("/app/projects/5/fields/9?sub=92");
    expect(await screen.findByText("journal-tab sub=92 field=9")).toBeInTheDocument();
    view.unmount();
    renderPage("/app/projects/5/fields/9?sub=999");
    expect(await screen.findByText("journal-tab sub=null field=9")).toBeInTheDocument();
  });

  it("redirects a sub-field id to its parent with ?sub=, keeping the tab", async () => {
    getFieldDetail.mockImplementation((u, p, id) =>
      Promise.resolve(id === "91" ? { projectName: "Tomatoes", field: subA, subFields: [] } : detail())
    );
    renderPage("/app/projects/5/fields/91?tab=map");
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/app/projects/5/fields/9?sub=91&tab=map"));
    expect(await screen.findByRole("heading", { name: "North-2" })).toBeInTheDocument();
  });

  it("renames the field and shows the new name", async () => {
    getFieldDetail.mockResolvedValue(detail());
    renameField.mockResolvedValue({ ...container, name: "North-3" });
    renderPage();
    await screen.findByRole("heading", { name: "North-2" });
    userEvent.click(screen.getByRole("button", { name: "Rename North-2" }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText("Field name");
    expect(input).toHaveAttribute("maxlength", "100");
    userEvent.clear(input);
    userEvent.type(input, "North-3");
    userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "North-3" })).toBeInTheDocument();
    expect(renameField).toHaveBeenCalledWith("u1", "5", 9, "North-3");
  });

  it("keeps the rename dialog open with a message when the rename fails", async () => {
    getFieldDetail.mockResolvedValue(detail());
    renameField.mockResolvedValue(undefined);
    renderPage();
    await screen.findByRole("heading", { name: "North-2" });
    userEvent.click(screen.getByRole("button", { name: "Rename North-2" }));
    const dialog = await screen.findByRole("dialog");
    userEvent.type(within(dialog).getByLabelText("Field name"), "x");
    userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Could not rename the field. Try again.")).toBeInTheDocument();
  });

  it("asks before deleting, then goes back to the fields list", async () => {
    getFieldDetail.mockResolvedValue(detail());
    deleteField.mockResolvedValue(true);
    renderPage();
    await screen.findByRole("heading", { name: "North-2" });
    userEvent.click(screen.getByRole("button", { name: "Delete North-2" }));
    const dialog = await screen.findByRole("dialog");
    expect(deleteField).not.toHaveBeenCalled();
    userEvent.click(within(dialog).getByRole("button", { name: "Delete field" }));
    expect(await screen.findByText("fields-list")).toBeInTheDocument();
    expect(deleteField).toHaveBeenCalledWith("u1", "5", 9);
  });

  it("stays on the page with a message when the delete fails", async () => {
    getFieldDetail.mockResolvedValue(detail());
    deleteField.mockResolvedValue(false);
    renderPage();
    await screen.findByRole("heading", { name: "North-2" });
    userEvent.click(screen.getByRole("button", { name: "Delete North-2" }));
    userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete field" }));
    expect(await screen.findByText("Could not delete the field. Try again.")).toBeInTheDocument();
    expect(screen.queryByText("fields-list")).not.toBeInTheDocument();
  });

  it("renders names as text, never as markup", async () => {
    const evil = "<img src=x onerror=alert(1)>";
    getFieldDetail.mockResolvedValue(detail({ projectName: evil, field: { ...container, name: evil } }));
    const { container: dom } = renderPage();
    expect(await screen.findByRole("heading", { name: evil })).toBeInTheDocument();
    expect(dom.querySelector("img")).toBeNull();
    expect(dom.querySelector("script")).toBeNull();
  });

  it("makes Rename and Delete icon-only on a phone, with the same names", async () => {
    installMatchMedia();
    setViewport(390);
    getFieldDetail.mockResolvedValue(detail());
    renderPage();
    const rename = await screen.findByRole("button", { name: "Rename North-2" });
    expect(rename).toHaveTextContent("");
    expect(screen.getByRole("button", { name: "Delete North-2" })).toHaveTextContent("");
    resetMatchMedia();
  });

  it("shows a notice handed over in router state once, then drops it from history", async () => {
    getFieldDetail.mockResolvedValue(detail());
    renderPage({ pathname: "/app/projects/5/fields/9", search: "?tab=map", state: { notice: "North-2 created. Draw its sub-fields on the map." } });

    const toast = await screen.findByText("North-2 created. Draw its sub-fields on the map.");
    expect(toast.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByTestId("where")).toHaveTextContent("/app/projects/5/fields/9?tab=map");
    expect(screen.getByTestId("state")).toHaveTextContent("null");
  });

  it("restores the document title when the page unmounts", async () => {
    document.title = "Before";
    getFieldDetail.mockResolvedValue(detail());
    const view = renderPage();
    await waitFor(() => expect(document.title).toBe("North-2 · Seeds Bank"));
    view.unmount();
    expect(document.title).toBe("Before");
  });

  it("uses the signed-in user's id, not one from the URL", async () => {
    getFieldDetail.mockResolvedValue(detail());
    renderPage("/app/projects/5/fields/9?userId=attacker");
    await screen.findByRole("heading", { name: "North-2" });
    expect(getFieldDetail).toHaveBeenCalledWith("u1", "5", "9");
  });
});
