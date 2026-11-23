import { Icon } from '../../../components/ui/Icon';
import { ProductImage } from '../../../components/ui/ProductImage';
import { formatCurrency } from '../../../utils/formatCurrency';

function optionsText(options) {
  if (!options || typeof options !== 'object') return '';
  if (options.description) return options.description;
  return Object.entries(options).map(([name, value]) => `${name}: ${value}`).join(' · ');
}

export function OrderItems({ items }) {
  return <ul className="order-overview-items">{items.map((item) => <li key={item.id}>
    <span className="order-item-symbol">{item.image ? <ProductImage image={item.image} name={item.name} /> : <Icon name="bag" />}</span>
    <div className="order-item-description"><h3>{item.name}</h3>
      {optionsText(item.options) && <p>{optionsText(item.options)}</p>}
      <span>Qty {item.quantity} <span aria-hidden="true">·</span> {formatCurrency(item.unitPriceMinor)} each</span>
    </div>
    <strong>{formatCurrency(item.unitPriceMinor * item.quantity)}</strong>
  </li>)}</ul>;
}
