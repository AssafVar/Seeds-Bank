import React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { goOffline, resetConnectivity } from "../../test-utils/connectivityControl";
import { aiStatus, httpError } from "../../test-utils/aiFixtures";
import * as api from "../../services/serverCalls";
import AccountAi from "./AccountAi";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["getAiStatus", "setAiConsent"]));

jest.setTimeout(20000);
afterEach(() => {
  resetConnectivity();
  jest.resetAllMocks();
});

const toggle = () => screen.findByRole("checkbox", { name: "Let our AI look at my plant photos" });

describe("Account: AI help", () => {
  it("is off until agreed: Agree records it once with the required version", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    api.setAiConsent.mockResolvedValue(aiStatus({ consent: true, consentVersion: 1 }));
    renderWithProviders(<AccountAi />);
    const sw = await toggle();
    expect(sw).not.toBeChecked();
    expect(screen.getByText(/Nothing is sent to the AI until you agree/)).toBeInTheDocument();

    userEvent.click(sw);
    const sheet = await screen.findByRole("dialog", { name: "Let our AI look at your plant photos?" });
    expect(within(sheet).getByText("To our own AI on our own server. It is not sent to other companies.")).toBeInTheDocument();
    expect(api.setAiConsent).not.toHaveBeenCalled(); // opening the notice records nothing

    userEvent.click(within(sheet).getByRole("button", { name: "Agree and continue" }));
    await waitFor(() => expect(api.setAiConsent).toHaveBeenCalledWith(true, 1));
    expect(api.setAiConsent).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("AI help is on. You can switch it off here any time.")).toBeInTheDocument();
    expect(await toggle()).toBeChecked();
  });

  it("declining (Not now or Close) sends nothing and leaves the switch off", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    renderWithProviders(<AccountAi />);
    userEvent.click(await toggle());
    userEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    userEvent.click(await toggle());
    userEvent.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.setAiConsent).not.toHaveBeenCalled();
    expect(await toggle()).not.toBeChecked();
  });

  it("withdrawing sends agreed=false at once and says waiting runs are cancelled", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ consent: true, consentVersion: 1 }));
    api.setAiConsent.mockResolvedValue(aiStatus({ consent: false, consentVersion: null }));
    renderWithProviders(<AccountAi />);
    const sw = await toggle();
    expect(sw).toBeChecked();
    userEvent.click(sw);
    await waitFor(() => expect(api.setAiConsent).toHaveBeenCalledWith(false, 1));
    expect(await screen.findByText(/AI help is off\. Waiting runs are cancelled/)).toBeInTheDocument();
    expect(await toggle()).not.toBeChecked();
  });

  it("a withdraw that fails shows the server message and keeps the switch on", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ consent: true, consentVersion: 1 }));
    api.setAiConsent.mockRejectedValue(httpError(500, { message: "<b>proxy says boom</b> internal-host-7" }));
    renderWithProviders(<AccountAi />);
    userEvent.click(await toggle());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not switch AI help off. Try again.");
    expect(alert).not.toHaveTextContent(/proxy|internal-host/); // the server body is never echoed
    expect(await toggle()).toBeChecked();
  });

  it("409 consent_version reads the status again and shows the notice again", async () => {
    api.getAiStatus.mockResolvedValueOnce(aiStatus({ requiredVersion: 1 })).mockResolvedValue(aiStatus({ requiredVersion: 2 }));
    api.setAiConsent.mockRejectedValue(httpError(409, { code: "consent_version", message: "The privacy notice has changed." }));
    renderWithProviders(<AccountAi />);
    userEvent.click(await toggle());
    userEvent.click(await screen.findByRole("button", { name: "Agree and continue" }));
    await waitFor(() => expect(api.getAiStatus).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("The notice changed. Please read it again before you agree.")).toBeInTheDocument();
    // Version 2 has no wording in this app: no agreement can be recorded against it.
    expect(screen.getByRole("button", { name: "Agree and continue" })).toBeDisabled();
    expect(screen.getByText(/This app cannot show the current privacy notice/)).toBeInTheDocument();
    expect(api.setAiConsent).toHaveBeenCalledTimes(1);
  });

  it("an unknown notice version never offers Agree", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ requiredVersion: 2 }));
    renderWithProviders(<AccountAi />);
    userEvent.click(await toggle());
    expect(await screen.findByRole("button", { name: "Agree and continue" })).toBeDisabled();
    expect(api.setAiConsent).not.toHaveBeenCalled();
  });

  it("shows 'Not available' when the server has AI off", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ enabled: false }));
    renderWithProviders(<AccountAi />);
    expect(await screen.findByText("AI help is not available on this server.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("offers a retry when the status cannot be read", async () => {
    api.getAiStatus.mockRejectedValueOnce(httpError(500, {})).mockResolvedValue(aiStatus());
    renderWithProviders(<AccountAi />);
    userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await toggle()).toBeInTheDocument();
  });

  it("offline: the switch is disabled with 'Needs signal' and nothing is sent", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    renderWithProviders(<AccountAi />);
    const sw = await toggle();
    goOffline();
    await waitFor(() => expect(sw).toBeDisabled());
    expect(screen.getByText("Needs signal")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.setAiConsent).not.toHaveBeenCalled();
  });

  it("offline: the Agree button in an open notice is aria-disabled and sends nothing", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    renderWithProviders(<AccountAi />);
    userEvent.click(await toggle());
    const agree = await screen.findByRole("button", { name: "Agree and continue" });
    goOffline();
    await waitFor(() => expect(agree).toHaveAttribute("aria-disabled", "true"));
    expect(screen.getAllByText("Needs signal").length).toBeGreaterThan(0);
    userEvent.click(agree);
    expect(api.setAiConsent).not.toHaveBeenCalled();
  });

  it("keeps Tab inside the open sheet, and gives focus back to the switch after Not now and after Close", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    renderWithProviders(<AccountAi />);
    const sw = await toggle();
    userEvent.click(sw);
    const sheet = await screen.findByRole("dialog");
    const inside = () => sheet.contains(document.activeElement);
    for (let i = 0; i < 6; i += 1) {
      userEvent.tab();
      expect(inside()).toBe(true);
    }
    for (let i = 0; i < 6; i += 1) {
      userEvent.tab({ shift: true });
      expect(inside()).toBe(true);
    }

    userEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sw).toHaveFocus();

    userEvent.click(sw);
    await screen.findByRole("dialog");
    userEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sw).toHaveFocus();
  });
});
