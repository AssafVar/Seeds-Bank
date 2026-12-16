import useAuth from "./useAuth";

// The active user for screens that greet or link a signed-in person. A session
// whose token ran out (offline window) is treated as signed out here, so no
// "Welcome back" or "Open the app" is shown for it.
export default function useSignedInUser() {
  const { activeUser } = useAuth() ?? {};
  return activeUser && !activeUser.expired ? activeUser : null;
}
