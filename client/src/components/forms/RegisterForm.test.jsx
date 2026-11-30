import React from "react";
import { act, fireEvent, screen } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders";
import RegisterForm from "./RegisterForm";

// extractErrorMessage itself is covered in serverCalls.test.js.
jest.mock("../../services/serverCalls", () => ({
  extractErrorMessage: (err) => err.response.data.message || err.response.data,
}));

const tooMany = { response: { status: 429, data: { message: "Too many attempts, try again in a minute." } } };

function setup(onLogin) {
  renderWithProviders(<RegisterForm isSignup={false} setIsSignup={jest.fn()} handleLogin={jest.fn()} />, {
    authValue: buildAuthValue({ onLogin }),
  });
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.com" } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "secret1" } });
}

const submit = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
  });
};

describe("RegisterForm error display", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("keeps the too-many-attempts message until the next submit", async () => {
    const onLogin = jest.fn().mockRejectedValueOnce(tooMany).mockResolvedValue({});
    setup(onLogin);

    await submit();
    expect(screen.getByText("Too many attempts, try again in a minute.")).toBeInTheDocument();

    act(() => jest.advanceTimersByTime(30000));
    expect(screen.getByText("Too many attempts, try again in a minute.")).toBeInTheDocument();

    await submit();
    expect(screen.queryByText("Too many attempts, try again in a minute.")).not.toBeInTheDocument();
  });

  it("keeps a server error on screen until the user edits a field", async () => {
    const onLogin = jest.fn().mockRejectedValue({ response: { status: 401, data: "Wrong email or password. Please try again." } });
    setup(onLogin);

    await submit();
    expect(screen.getByRole("alert")).toHaveTextContent("Wrong email or password. Please try again.");

    act(() => jest.advanceTimersByTime(30000));
    expect(screen.getByRole("alert")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "secret2" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname + location.search}</div>;
}

describe("RegisterForm return-to after login", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const loginFrom = async (from) => {
    const onLogin = jest.fn().mockResolvedValue({});
    renderWithProviders(
      <>
        <RegisterForm isSignup={false} setIsSignup={jest.fn()} handleLogin={jest.fn()} />
        <Where />
      </>,
      { authValue: buildAuthValue({ onLogin }), route: { pathname: "/about", state: from === undefined ? undefined : { from } } }
    );
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.com" } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "secret1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    });
    act(() => jest.advanceTimersByTime(1100));
    return screen.getByTestId("where").textContent;
  };

  it("returns to the /app page the guard sent the user from", async () => {
    expect(await loginFrom({ pathname: "/app/projects/5/fields", search: "?page=2" })).toBe("/app/projects/5/fields?page=2");
  });

  it("goes to /app when there is nothing to return to", async () => {
    expect(await loginFrom(undefined)).toBe("/app");
  });

  it.each(["//evil.com", "/\\evil.com", "https://evil.com", ["javascript", "alert(1)"].join(":"), "/projects/5"])(
    "ignores the unsafe return-to %s and goes to /app",
    async (from) => {
      expect(await loginFrom(from)).toBe("/app");
    }
  );

  it("never reads a return-to from the query string", async () => {
    const onLogin = jest.fn().mockResolvedValue({});
    renderWithProviders(
      <>
        <RegisterForm isSignup={false} setIsSignup={jest.fn()} handleLogin={jest.fn()} />
        <Where />
      </>,
      { authValue: buildAuthValue({ onLogin }), route: "/about?from=/app/admin&returnTo=https://evil.com" }
    );
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.com" } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "secret1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    });
    act(() => jest.advanceTimersByTime(1100));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/app$/);
  });
});

describe("RegisterForm sign-up password rules", () => {
  const signup = async (password) => {
    const onLogin = jest.fn().mockResolvedValue({});
    renderWithProviders(<RegisterForm isSignup setIsSignup={jest.fn()} handleLogin={jest.fn()} />, {
      authValue: buildAuthValue({ onLogin }),
    });
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.com" } });
    fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: password } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: password } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    });
    return onLogin;
  };

  it("rejects a 7-character password without calling the server", async () => {
    const onLogin = await signup("1234567");
    expect(screen.getByText("Password must be at least 8 characters")).toBeInTheDocument();
    expect(onLogin).not.toHaveBeenCalled();
  });

  it("rejects a password over 72 characters", async () => {
    const onLogin = await signup("a".repeat(73));
    expect(screen.getByText("Password must be at most 72 characters")).toBeInTheDocument();
    expect(onLogin).not.toHaveBeenCalled();
  });

  it("accepts an 8-character password and signs up with email and password only", async () => {
    const onLogin = await signup("12345678");
    expect(onLogin).toHaveBeenCalledWith("a@b.com", "12345678", "signup");
  });
});

describe("RegisterForm field errors", () => {
  const renderForm = (isSignup = false) => {
    const onLogin = jest.fn().mockResolvedValue({});
    renderWithProviders(<RegisterForm isSignup={isSignup} />, { authValue: buildAuthValue({ onLogin }) });
    return onLogin;
  };
  const clickSubmit = async (name) => {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
    });
  };

  it("marks each empty field invalid, describes it, and focuses the first one", async () => {
    const onLogin = renderForm(true);
    await clickSubmit(/create account/i);

    const email = screen.getByLabelText(/email/i);
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAccessibleDescription("Enter your email address");
    expect(screen.getByLabelText(/^password/i)).toHaveAccessibleDescription("Enter your password");
    expect(screen.getByLabelText(/confirm password/i)).toHaveAccessibleDescription("Confirm your password");
    expect(email).toHaveFocus();
    expect(onLogin).not.toHaveBeenCalled();
  });

  it("marks only the field that is wrong", async () => {
    renderForm(true);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.com" } });
    fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: "12345678" } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: "87654321" } });
    await clickSubmit(/create account/i);

    expect(screen.getByLabelText(/email/i)).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByLabelText(/^password/i)).toHaveAttribute("aria-invalid", "false");
    const confirm = screen.getByLabelText(/confirm password/i);
    expect(confirm).toHaveAttribute("aria-invalid", "true");
    expect(confirm).toHaveAccessibleDescription("Passwords do not match");
    expect(confirm).toHaveFocus();
  });

  it("clears a field's error once the user edits it", async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "not-an-email" } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "secret1" } });
    await clickSubmit(/log in/i);
    expect(screen.getByText("Please enter a valid email address")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.com" } });
    expect(screen.queryByText("Please enter a valid email address")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toHaveAttribute("aria-invalid", "false");
  });

  it("keeps the 8 to 72 hint as the password description until there is an error", () => {
    renderForm(true);
    expect(screen.getByLabelText(/^password/i)).toHaveAccessibleDescription("8 to 72 characters");
  });
});
