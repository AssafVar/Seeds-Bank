import React, { useState } from "react";
import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import NeedsSignalButton from "./NeedsSignalButton";
import OfflineUiProvider from "./OfflineUiProvider";

function Form({ onSave, onSubmit, disabled }) {
  const [name, setName] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(name);
      }}
    >
      <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <NeedsSignalButton type="submit" variant="contained" disabled={disabled} onClick={onSave}>
        Create project
      </NeedsSignalButton>
    </form>
  );
}

const renderForm = (props = {}) => {
  const onSave = jest.fn();
  const onSubmit = jest.fn();
  renderWithProviders(
    <OfflineUiProvider>
      <Form onSave={onSave} onSubmit={onSubmit} {...props} />
    </OfflineUiProvider>
  );
  return { onSave, onSubmit };
};

describe("NeedsSignalButton", () => {
  afterEach(resetConnectivity);

  it("is a plain button online", () => {
    const { onSave, onSubmit } = renderForm();
    const button = screen.getByRole("button", { name: "Create project" });
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(screen.queryByText("Needs signal")).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("offline: stays focusable, is aria-disabled, and is described by the Needs signal caption", () => {
    renderForm();
    goOffline();
    const button = screen.getByRole("button", { name: "Create project" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).not.toBeDisabled();
    const caption = screen.getByText("Needs signal");
    expect(button.getAttribute("aria-describedby")).toBe(caption.id);
    expect(button).toHaveAccessibleDescription("Needs signal");
    act(() => button.focus());
    expect(button).toHaveFocus();
  });

  it("offline: a tap shows the Toast, runs nothing, keeps the typed value and the focus", () => {
    const { onSave, onSubmit } = renderForm();
    userEvent.type(screen.getByLabelText("Name"), "Tomatoes");
    goOffline();
    const button = screen.getByRole("button", { name: "Create project" });
    act(() => button.focus());
    userEvent.click(button);
    expect(onSave).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Needs signal. Nothing was saved yet.")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Tomatoes");
    expect(button).toHaveFocus();
  });

  it("comes back to normal when signal returns, on the same element", () => {
    const { onSave } = renderForm();
    const button = screen.getByRole("button", { name: "Create project" });
    goOffline();
    expect(screen.getByRole("button", { name: "Create project" })).toBe(button);
    goOnline();
    expect(screen.getByRole("button", { name: "Create project" })).toBe(button);
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(screen.queryByText("Needs signal")).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("a natively disabled button stays disabled and shows no caption", () => {
    renderForm({ disabled: true });
    goOffline();
    const button = screen.getByRole("button", { name: "Create project" });
    expect(button).toBeDisabled();
    expect(screen.queryByText("Needs signal")).not.toBeInTheDocument();
  });

  it("in a row only the main button prints the caption; the others point at it", () => {
    renderWithProviders(
      <OfflineUiProvider>
        <NeedsSignalButton caption={false} aria-describedby="row-cap">Save and add another</NeedsSignalButton>
        <NeedsSignalButton captionId="row-cap">Add plant</NeedsSignalButton>
      </OfflineUiProvider>
    );
    goOffline();
    expect(screen.getAllByText("Needs signal")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Save and add another" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Save and add another" })).toHaveAccessibleDescription("Needs signal");
    expect(screen.getByRole("button", { name: "Add plant" })).toHaveAccessibleDescription("Needs signal");
  });

  it("keeps an aria-describedby the caller passed", () => {
    renderWithProviders(
      <OfflineUiProvider>
        <p id="hint">Hint</p>
        <NeedsSignalButton aria-describedby="hint">Save</NeedsSignalButton>
      </OfflineUiProvider>
    );
    goOffline();
    expect(screen.getByRole("button", { name: "Save" })).toHaveAccessibleDescription("Hint Needs signal");
  });
});
