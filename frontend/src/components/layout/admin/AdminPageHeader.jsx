import './admin-page-header.css';

export function AdminPageHeader({ title, description, metadata, actions }) {
  return <header className="admin-page-header">
    <div className="admin-page-header-main">
      <div className="admin-page-title-line"><h1 className="admin-page-title">{title}</h1>{metadata}</div>
      {description && <p className="admin-page-description">{description}</p>}
    </div>
    {actions && <div className="admin-page-header-actions">{actions}</div>}
  </header>;
}
