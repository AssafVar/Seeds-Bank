import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import useInstall from "../hooks/useInstall";
import InstallProvider from "./InstallProvider";

function Probe() {
  const { canInstall, install, isStandalone, isIos } = useInstall();
  return (
    <div>
      <span>{`can:${canInstall} standalone:${isStandalone} ios:${isIos}`}</span>
      <button onClick={async () => { window.__result = await install(); }}>install</button>
    </div>
  );
}
const renderProbe = () => render(<InstallProvider><Probe /></InstallProvider>);

describe("InstallProvider", () => {
  afterEach(() => {
    delete window.__result;
    delete window.matchMedia;
  });

  it("captures the install prompt and runs it once", async () => {
    renderProbe();
    expect(screen.getByText(/can:false/)).toBeInTheDocument();
    const event = new Event("beforeinstallprompt", { cancelable: true });
    event.prompt = jest.fn().mockResolvedValue();
    event.userChoice = Promise.resolve({ outcome: "accepted" });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByText(/can:true/)).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "install" }));
    await waitFor(() => expect(window.__result).toBe("accepted"));
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/can:false/)).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "install" }));
    await waitFor(() => expect(window.__result).toBe("unavailable"));
  });

  it("reports standalone mode when launched from the home screen", () => {
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    renderProbe();
    expect(screen.getByText(/standalone:true/)).toBeInTheDocument();
  });

  it("sets isStandalone after the app is installed", () => {
    renderProbe();
    act(() => {
      window.dispatchEvent(new Event("appinstalled"));
    });
    expect(screen.getByText(/standalone:true/)).toBeInTheDocument();
  });

  it("detects iOS from the user agent", () => {
    const original = Object.getOwnPropertyDescriptor(window.navigator, "userAgent");
    Object.defineProperty(window.navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", configurable: true });
    renderProbe();
    expect(screen.getByText(/ios:true/)).toBeInTheDocument();
    if (original) Object.defineProperty(window.navigator, "userAgent", original);
  });
});
