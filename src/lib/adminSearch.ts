import { createContext } from "react";

// Keep typed names and addresses out of router state, browser history and analytics.
export const AdminSearch = createContext<{ value: string; set: (value: string) => void }>({
  value: "",
  set: () => {},
});
