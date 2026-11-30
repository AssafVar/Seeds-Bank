import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import useEditPanel from "./useEditPanel";

const rows = [{ id: 4, name: "Four" }];

function Probe({ ready = true }) {
  const { isOpen, isNew, editing, form, openNew, openRow, close } = useEditPanel({
    rows,
    ready,
    emptyForm: { name: "" },
    toForm: (r) => ({ name: r.name }),
  });
  const { search } = useLocation();
  return (
    <div>
      <p data-testid="state">{`${isOpen}|${isNew}|${editing?.id ?? "-"}|${form.name}|${search}`}</p>
      <button onClick={openNew}>new</button>
      <button onClick={() => openRow(rows[0])}>row</button>
      <button onClick={close}>close</button>
    </div>
  );
}

const state = () => screen.getByTestId("state").textContent;

describe("useEditPanel", () => {
  it("is closed with no ?edit", () => {
    renderWithProviders(<Probe />);
    expect(state()).toBe("false|false|-||");
  });

  it("openNew and openRow set the param and the form; close removes it", () => {
    renderWithProviders(<Probe />, { route: "/x?keep=1" });

    userEvent.click(screen.getByText("row"));
    expect(state()).toBe("true|false|4|Four|?keep=1&edit=4");

    userEvent.click(screen.getByText("new"));
    expect(state()).toBe("true|true|-||?keep=1&edit=new");

    userEvent.click(screen.getByText("close"));
    expect(state()).toBe("false|false|-||?keep=1");
  });

  it.each(["9", "abc", "4abc", "04x", "-4", "4.0", "1e1", "99999999999"])("drops ?edit=%s once ready", async (value) => {
    renderWithProviders(<Probe />, { route: `/x?edit=${value}` });
    await waitFor(() => expect(state()).toBe("false|false|-||"));
  });

  it("keeps an unmatched ?edit while the list is still loading", () => {
    renderWithProviders(<Probe ready={false} />, { route: "/x?edit=9" });
    expect(state()).toContain("?edit=9");
  });
});
