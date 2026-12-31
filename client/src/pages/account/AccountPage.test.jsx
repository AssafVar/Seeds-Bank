import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import AccountPage from "./AccountPage.jsx";

jest.mock("../../services/serverCalls", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["updateProfile", "changePassword", "deleteAccount"])
);

const authValue = buildAuthValue({ activeUser: { userId: "u1", userName: "Casey", email: "casey@example.com", token: "t" } });

function Where() {
  const { pathname, hash } = useLocation();
  return <div data-testid="where">{pathname + hash}</div>;
}

describe("AccountPage", () => {
  let scrollSpy;
  beforeEach(() => {
    scrollSpy = jest.fn();
    Element.prototype.scrollIntoView = scrollSpy;
  });
  afterEach(() => {
    delete Element.prototype.scrollIntoView;
  });

  it("renders the five anchored sections, each labelled by its heading", () => {
    renderWithProviders(<AccountPage />, { authValue });

    expect(screen.getByRole("heading", { level: 1, name: "Account" })).toBeInTheDocument();
    [
      ["details", "Name and email"],
      ["password", "Password"],
      ["appearance", "Appearance"],
      ["session", "Session"],
      ["delete", "Delete account"],
    ].forEach(([id, title]) => {
      const section = document.getElementById(id);
      expect(section).toHaveAccessibleName(title);
      expect(within(section).getByRole("heading", { level: 2, name: title })).toBeInTheDocument();
    });
  });

  it("has a jump bar nav with a link per section and the first one current", () => {
    renderWithProviders(<AccountPage />, { authValue });

    const nav = screen.getByRole("navigation", { name: "Jump to section" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["Details", "Password", "Appearance", "AI help", "Session", "Delete"]);
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["#details", "#password", "#appearance", "#ai", "#session", "#delete"]);
    expect(links[0]).toHaveAttribute("aria-current", "true");
    expect(links[1]).not.toHaveAttribute("aria-current");
  });

  it("the current chip is marked by more than colour (bold and underlined) and every chip is a 44 px target", () => {
    renderWithProviders(<AccountPage />, { authValue });
    const links = within(screen.getByRole("navigation", { name: "Jump to section" })).getAllByRole("link");
    expect(links[0]).toHaveStyle({ textDecoration: "underline", fontWeight: "700" });
    expect(links[1]).not.toHaveStyle({ textDecoration: "underline" });
    links.forEach((l) => expect(l).toHaveStyle({ minHeight: "44px" }));
  });

  it("scrolls to a section, sets the hash with replace and marks the chip current", () => {
    renderWithProviders(
      <>
        <AccountPage />
        <Where />
      </>,
      { authValue }
    );

    userEvent.click(screen.getByRole("link", { name: "Appearance" }));

    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy.mock.instances[0]).toBe(document.getElementById("appearance"));
    expect(screen.getByTestId("where")).toHaveTextContent("/#appearance");
    expect(screen.getByRole("link", { name: "Appearance" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("link", { name: "Details" })).not.toHaveAttribute("aria-current");
  });

  it("scrolls to the section named in the hash on load", () => {
    renderWithProviders(<AccountPage />, { authValue, route: "/app/account#password" });

    expect(scrollSpy.mock.instances[0]).toBe(document.getElementById("password"));
    expect(screen.getByRole("link", { name: "Password" })).toHaveAttribute("aria-current", "true");
  });

  it("ignores a hash that is not one of its sections", () => {
    renderWithProviders(<AccountPage />, { authValue, route: "/app/account#main" });

    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it("does not crash when the session has just been cleared", () => {
    renderWithProviders(<AccountPage />, { authValue: buildAuthValue({ activeUser: null }) });

    expect(screen.getByRole("heading", { level: 1, name: "Account" })).toBeInTheDocument();
  });

  describe("while scrolling", () => {
    let observerCallback;
    beforeEach(() => {
      window.IntersectionObserver = jest.fn((cb) => {
        observerCallback = cb;
        return { observe: jest.fn(), disconnect: jest.fn() };
      });
    });
    afterEach(() => {
      delete window.IntersectionObserver;
    });

    const sectionReachesTop = (id) =>
      act(() => observerCallback([{ isIntersecting: true, target: document.getElementById(id) }]));

    it("moves the hash to the highlighted section once the user scrolls by hand", () => {
      renderWithProviders(
        <>
          <AccountPage />
          <Where />
        </>,
        { authValue, route: "/app/account#password" }
      );
      fireEvent.wheel(window);
      sectionReachesTop("delete");

      expect(screen.getByTestId("where")).toHaveTextContent("/app/account#delete");
      expect(screen.getByRole("link", { name: "Delete" })).toHaveAttribute("aria-current", "true");
    });

    it("does not fall back to a section that left the band while a chip was pinned", () => {
      renderWithProviders(
        <>
          <AccountPage />
          <Where />
        </>,
        { authValue, route: "/app/account" }
      );
      act(() => observerCallback([{ isIntersecting: true, target: document.getElementById("details") }]));
      userEvent.click(screen.getByRole("link", { name: "Password" }));
      // While pinned, Details scrolls out and Session comes in.
      act(() =>
        observerCallback([
          { isIntersecting: false, target: document.getElementById("details") },
          { isIntersecting: true, target: document.getElementById("session") },
        ])
      );
      fireEvent.wheel(window);
      fireEvent.scroll(window);

      expect(screen.getByTestId("where")).toHaveTextContent("/app/account#session");
    });

    it("picks the last section at the bottom of the page", () => {
      renderWithProviders(
        <>
          <AccountPage />
          <Where />
        </>,
        { authValue, route: "/app/account" }
      );
      act(() => observerCallback([{ isIntersecting: true, target: document.getElementById("appearance") }]));
      Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: 1500 });
      window.scrollY = 900;
      window.innerHeight = 600;
      fireEvent.wheel(window);
      fireEvent.scroll(window);

      expect(screen.getByTestId("where")).toHaveTextContent("/app/account#delete");
      expect(screen.getByRole("link", { name: "Delete" })).toHaveAttribute("aria-current", "true");
      delete document.documentElement.scrollHeight;
      window.scrollY = 0;
      window.innerHeight = 768;
    });

    it("leaves the URL alone when nobody has scrolled (the first highlight on load)", () => {
      renderWithProviders(
        <>
          <AccountPage />
          <Where />
        </>,
        { authValue, route: "/app/account" }
      );
      sectionReachesTop("details");

      expect(screen.getByTestId("where")).toHaveTextContent(/^\/app\/account$/);
    });
  });
});
