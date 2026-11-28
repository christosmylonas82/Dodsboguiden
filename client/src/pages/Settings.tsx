import { SettingsBody } from '../components/SettingsBody';
import { useAuth } from '../context/AuthContext';
import { GuestSettings } from '../guest/GuestSettings';

export function SettingsPage() {
  const { isGuest } = useAuth();
  return (
    <div>
      <h1 className="text-3xl font-semibold text-text">Inställningar</h1>
      <div className="mt-6">{isGuest ? <GuestSettings /> : <SettingsBody />}</div>
    </div>
  );
}
