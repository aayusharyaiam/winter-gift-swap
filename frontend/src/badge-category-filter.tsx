import type { BadgeCategory } from './badges';

const CATEGORIES: BadgeCategory[] = ['all', 'matches', 'meetups', 'gifts', 'trust', 'discovery', 'wishlist', 'special'];

export function BadgeCategoryFilter({ onSelect, active }: { onSelect: (category: BadgeCategory) => void; active: BadgeCategory }) {
  return (
    <div className="badge-category-filter" role="group" aria-label="Filter badges">
      {CATEGORIES.map(category => (
        <button
          key={category}
          type="button"
          className={category === active ? 'filter-pill active' : 'filter-pill'}
          aria-pressed={category === active}
          onClick={() => onSelect(category)}
        >
          {category === 'all' ? 'All badges' : category.charAt(0).toUpperCase() + category.slice(1)}
        </button>
      ))}
    </div>
  );
}
