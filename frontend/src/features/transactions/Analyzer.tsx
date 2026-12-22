import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { StatementImportModal } from './StatementImportModal';
export default function Analyzer() {
  const { user } = useAuth();
  const navigate = useNavigate();
  return <StatementImportModal isOpen temporaryDemo={!!user?.demoExpiresAt} onClose={() => navigate('/transactions')} />;
}
