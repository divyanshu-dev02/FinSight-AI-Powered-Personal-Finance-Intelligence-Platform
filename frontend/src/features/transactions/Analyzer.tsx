import { useNavigate } from 'react-router-dom';
import { StatementImportModal } from './StatementImportModal';
export default function Analyzer() {
  const navigate = useNavigate();
  return <StatementImportModal isOpen onClose={() => navigate('/transactions')} />;
}
