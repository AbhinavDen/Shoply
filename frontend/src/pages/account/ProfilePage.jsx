import { AccountProfile } from '../../features/account';

import { useAuth } from '../../features/auth';

export default function ProfilePage() {
  const { data: user } = useAuth();
  return <AccountProfile key={user?.id} />;
}
