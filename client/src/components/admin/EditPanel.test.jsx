import { render, screen } from "@testing-library/react";
import { setViewport } from "../../test-utils/mockMatchMedia";
import userEvent from "@testing-library/user-event";
import EditPanel from "./EditPanel.jsx";

const baseProps = {
  open: true,
  onClose: jest.fn(),
  title: "Add worker",
  message: "",
  onSave: jest.fn(),
  saveLabel: "Save",
  saving: false,
  saveDisabled: false,
  children: <input aria-label="Worker name" />,
};

describe("EditPanel", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("renders nothing when closed", () => {
    render(<EditPanel {...baseProps} open={false} />);

    expect(screen.queryByText("Add worker")).not.toBeInTheDocument();
  });

  it("renders the title, children, and message when open", () => {
    render(<EditPanel {...baseProps} message="All fields required." />);

    expect(screen.getByText("Add worker")).toBeInTheDocument();
    expect(screen.getByLabelText("Worker name")).toBeInTheDocument();
    expect(screen.getByText("All fields required.")).toBeInTheDocument();
  });

  it("calls onClose when Cancel is clicked", () => {
    render(<EditPanel {...baseProps} />);

    userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(baseProps.onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onSave when the save button is clicked", () => {
    render(<EditPanel {...baseProps} />);

    userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(baseProps.onSave).toHaveBeenCalledTimes(1);
  });

  it("disables the save button when saveDisabled is true", () => {
    render(<EditPanel {...baseProps} saveDisabled />);

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("shows a spinner instead of the save label while saving", () => {
    render(<EditPanel {...baseProps} saving />);

    expect(screen.queryByText("Save")).not.toBeInTheDocument();
  });

  it("is a labelled dialog and closes with the X button and Escape", () => {
    render(<EditPanel {...baseProps} />);

    expect(screen.getByRole("dialog", { name: "Add worker" })).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Close" }));
    userEvent.keyboard("{Escape}");

    expect(baseProps.onClose).toHaveBeenCalledTimes(2);
  });

  it("anchors to the right on desktop and to the bottom below sm", () => {
    const { unmount } = render(<EditPanel {...baseProps} />);
    expect(document.querySelector(".MuiDrawer-paperAnchorRight")).not.toBeNull();
    unmount();

    setViewport(390);
    render(<EditPanel {...baseProps} />);
    expect(document.querySelector(".MuiDrawer-paperAnchorBottom")).not.toBeNull();
  });

  it("offers no Delete button without onDelete", () => {
    render(<EditPanel {...baseProps} />);

    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });

  it("asks for confirmation before calling onDelete", () => {
    const onDelete = jest.fn();
    render(<EditPanel {...baseProps} onDelete={onDelete} deleteNoun="worker" />);

    userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText("Delete this worker?")).toBeInTheDocument();

    const confirm = screen.getAllByRole("button", { name: "Delete" }).pop();
    userEvent.click(confirm);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
