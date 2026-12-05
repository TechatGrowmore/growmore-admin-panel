import { useState, useEffect, useRef } from 'react';
import { useClient } from '../context/ClientContext';

export default function ClientSwitcher() {
  const { clients, clientsLoading, selectedClient, selectClient } = useClient();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const handleClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const selected = clients.find((c) => c.id === selectedClient);

  return (
    <div className="sidebar-client">
      <div className="sidebar-client-label">Selected Client</div>
      <div className="client-switcher" ref={ref}>
        <button
          id="client-switcher-btn"
          className="client-switcher-btn"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          disabled={clients.length === 0}
        >
          <span className="dot" />
          <span className="client-switcher-name">
            {selected ? selected.name : clientsLoading ? 'Loading...' : 'No clients'}
          </span>
          <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>▼</span>
        </button>

        {open && (
          <div className="client-switcher-dropdown">
            {clients.map((client) => (
              <button
                key={client.id}
                className={selectedClient === client.id ? 'active' : ''}
                onClick={() => { selectClient(client.id); setOpen(false); }}
              >
                <span className="dot" style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--success)' }} />
                {client.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
