import { Icon } from '../../../components/ui/Icon';

export function StatusPill({ hidden }) {
  return <span className={`admin-review-status ${hidden ? 'is-hidden' : 'is-visible'}`}>
    <Icon name={hidden ? 'eye-off' : 'eye'} />{hidden ? 'Hidden' : 'Visible'}
  </span>;
}
