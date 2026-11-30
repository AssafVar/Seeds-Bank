import { act, fireEvent, screen } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import AuthPage from "./AuthPage.jsx";

jest.mock("../../services/serverCalls", () => ({
  extractErrorMessage: (err) => err.response.data.message || err.response.data,
}));

function Where() {
  const { pathname } = useLocation();
  return <div data-testid="where">{pathname}</div>;
}

const fillSignIn = () => {
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.com" } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "secret12" } });
};

describe("AuthPage", () => {
  afterEach(() => jest.useRealTimers());

  it("sign in: has its own title, heading and password-manager attributes", () => {
    renderWithProviders(<AuthPage mode="signin" />);

    expect(document.title).toBe("Sign in · Seeds Bank");
    expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toHaveAttribute("autocomplete", "email");
    expect(screen.getByLabelText(/password/i)).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/signup");
  });

  it("sign up: has its own title, new-password fields and a link to sign in", () => {
    renderWithProviders(<AuthPage mode="signup" />);

    expect(document.title).toBe("Create account · Seeds Bank");
    expect(screen.getByRole("heading", { level: 1, name: "Create your account" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^password/i)).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText(/confirm password/i)).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByText("8 to 72 characters")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/signin");
  });

  it("only mentions the return trip when a guard sent the visitor with a valid /app path", () => {
    const { unmount } = renderWithProviders(<AuthPage mode="signin" />, {
      route: { pathname: "/signin", state: { from: { pathname: "/app/projects" } } },
    });
    expect(screen.getByText("Sign in to continue to that page.")).toBeInTheDocument();
    unmount();
    renderWithProviders(<AuthPage mode="signin" />, {
      route: { pathname: "/signin", state: { from: "//evil.com" } },
    });
    expect(screen.queryByText("Sign in to continue to that page.")).not.toBeInTheDocument();
  });

  it("shows the server's error when sign in fails", async () => {
    const onLogin = jest.fn().mockRejectedValue({ response: { status: 401, data: "Wrong email or password. Please try again." } });
    renderWithProviders(<AuthPage mode="signin" />, { authValue: buildAuthValue({ onLogin }) });
    fillSignIn();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Wrong email or password. Please try again.");
  });

  it("sign up logs in with the same details, then goes to /app", async () => {
    jest.useFakeTimers();
    const onLogin = jest.fn().mockResolvedValue({});
    renderWithProviders(
      <Routes>
        <Route path="/signup" element={<AuthPage mode="signup" />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      { authValue: buildAuthValue({ onLogin }), route: "/signup" }
    );
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.com" } });
    fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: "secret12" } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: "secret12" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    });
    expect(onLogin).toHaveBeenNthCalledWith(1, "a@b.com", "secret12", "signup");
    expect(onLogin).toHaveBeenNthCalledWith(2, "a@b.com", "secret12", "login");
    act(() => jest.advanceTimersByTime(1100));
    expect(screen.getByTestId("where")).toHaveTextContent("/app");
  });

  it("sign up sends the visitor to sign in when the follow-up login fails", async () => {
    jest.useFakeTimers();
    const onLogin = jest.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("down"));
    renderWithProviders(
      <Routes>
        <Route path="/signup" element={<AuthPage mode="signup" />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      { authValue: buildAuthValue({ onLogin }), route: "/signup" }
    );
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.com" } });
    fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: "secret12" } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: "secret12" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    });
    expect(screen.getByText("Account created — log in to continue")).toBeInTheDocument();
    act(() => jest.advanceTimersByTime(1600));
    expect(screen.getByTestId("where")).toHaveTextContent("/signin");
  });
});
