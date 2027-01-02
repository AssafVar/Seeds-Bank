import React from "react";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { aiStatus } from "../../test-utils/aiFixtures";
import * as api from "../../services/serverCalls";
import AiGroupButton from "./AiGroupButton";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["getAiStatus", "setAiConsent"]));

const Where = () => <p>at {useLocation().pathname}</p>;
const LINES = [{ id: 1, name: "TX-12", populations: [{ id: 7, name: "F2", plantCount: 60 }] }];
const view = (lines) =>
  renderWithProviders(
    <Routes>
      <Route path="/" element={<AiGroupButton projectId="p1" lines={lines} />} />
      <Route path="*" element={<Where />} />
    </Routes>
  );

afterEach(() => jest.resetAllMocks());

describe("AiGroupButton", () => {
  it("is hidden while AI is off on the server", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus({ enabled: false }));
    view(LINES);
    await waitFor(() => expect(api.getAiStatus).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Group with AI" })).not.toBeInTheDocument();
  });

  it("is hidden when no population has plants", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    view([{ id: 1, name: "L", populations: [{ id: 7, name: "F2", plantCount: 0 }] }]);
    await waitFor(() => expect(api.getAiStatus).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Group with AI" })).not.toBeInTheDocument();
  });

  it("with one planted population it opens that population's AI page", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    view(LINES);
    userEvent.click(await screen.findByRole("button", { name: "Group with AI" }));
    expect(await screen.findByText("at /app/projects/p1/populations/7/ai")).toBeInTheDocument();
  });

  it("with several it asks which population first", async () => {
    api.getAiStatus.mockResolvedValue(aiStatus());
    view([{ id: 1, name: "TX-12", populations: [{ id: 7, name: "F2", plantCount: 60 }, { id: 8, name: "F3", plantCount: 2 }] }]);
    userEvent.click(await screen.findByRole("button", { name: "Group with AI" }));
    userEvent.click(await screen.findByRole("menuitem", { name: "F3 · 2 plants" }));
    expect(await screen.findByText("at /app/projects/p1/populations/8/ai")).toBeInTheDocument();
  });
});
