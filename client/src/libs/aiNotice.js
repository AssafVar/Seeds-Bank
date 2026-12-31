// The privacy notice the person agrees to before the AI looks at their photos. The wording is tied to the
// version the server reports (status.requiredVersion). The app only holds the wording for versions it can
// stand behind: version 1 is "our own AI on our own server". A version this copy does not know (for example
// when the server is pointed at an outside AI provider) must NOT be agreed to with this wording, so the sheet
// shows no Agree button until the app is updated with the matching notice.
export const CONSENT_NOTICES = {
  1: {
    title: "Let our AI look at your plant photos?",
    points: [
      {
        icon: "upload",
        heading: "What is sent",
        text: "Only the photos of the plants you ask about, and the names, options and notes of the traits you approve.",
      },
      { icon: "server", heading: "Where it goes", text: "To our own AI on our own server. It is not sent to other companies." },
      { icon: "hidden", heading: "What is not sent", text: "Your name, your location, field names, or photo details such as GPS and time." },
      {
        icon: "control",
        heading: "You stay in control",
        text: "Switch this off any time in Account, under AI help. AI answers stay “not confirmed” until you accept them.",
      },
    ],
  },
};

export const getConsentNotice = (version) => CONSENT_NOTICES[version] ?? null;

export const NOTICE_CHANGED_MESSAGE = "The notice changed. Please read it again before you agree.";
export const NOTICE_UNKNOWN_MESSAGE = "This app cannot show the current privacy notice, so AI help cannot be switched on. Reload the page and try again.";
export const AI_NOT_AVAILABLE = "AI help is not available on this server.";
export const AI_ON_FAILED = "Could not switch AI help on. Try again.";
export const AI_OFF_FAILED = "Could not switch AI help off. Try again.";
export const AI_LOAD_FAILED = "Could not load AI help.";
export const CONNECTION_NEEDED = "Needs signal";
