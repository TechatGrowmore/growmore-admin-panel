import { createContext, Fragment, useCallback, useContext, useEffect, useState } from 'react';

const ClientContext = createContext(null);
const STORAGE_KEY = 'gm_selected_client';

/**
 * Holds the client site chosen in the sidebar, shared by every client-specific page.
 * The choice survives navigation and page reloads.
 */
export function ClientProvider({ children }) {
  const [clients, setClients] = useState([]);
  const [clientsLoading, setClientsLoading] = useState(true);
  const [storedId, setStoredId] = useState(() => localStorage.getItem(STORAGE_KEY));

  const refreshClients = useCallback(
    () =>
      fetch('/api/clients', { credentials: 'include' })
        .then((r) => r.json())
        .then((d) => setClients(d.clients || []))
        .catch(() => {})
        .finally(() => setClientsLoading(false)),
    []
  );

  useEffect(() => {
    refreshClients();
  }, [refreshClients]);

  // Fall back to the first (oldest) client if the saved one is gone or not accessible
  const selectedClient = clients.some((c) => c.id === storedId) ? storedId : clients[0]?.id ?? null;

  const selectClient = useCallback((id) => {
    localStorage.setItem(STORAGE_KEY, id);
    setStoredId(id);
  }, []);

  return (
    <ClientContext.Provider
      value={{ clients, clientsLoading, selectedClient, selectClient, refreshClients }}
    >
      {children}
    </ClientContext.Provider>
  );
}

export function useClient() {
  return useContext(ClientContext);
}

/**
 * Wraps a client-specific page: waits for the client list, and remounts the page
 * when the client changes so no data from the previous site is left on screen.
 */
export function ClientScoped({ children }) {
  const { selectedClient, clientsLoading } = useClient();
  if (clientsLoading) {
    return (
      <div className="page-loading">
        <div className="spinner" />
        <span>Loading client...</span>
      </div>
    );
  }
  return <Fragment key={selectedClient ?? 'none'}>{children}</Fragment>;
}
