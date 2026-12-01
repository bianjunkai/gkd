import type { ReactNode, SVGProps } from 'react';

// 单线图标：统一 1.7 描边、跟随文字颜色；纯装饰，对读屏隐藏。

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function createIcon(name: string, children: ReactNode) {
  function Icon({ size = 20, ...rest }: IconProps) {
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        {...rest}
      >
        {children}
      </svg>
    );
  }
  Icon.displayName = name;
  return Icon;
}

export const PlusIcon = createIcon(
  'PlusIcon',
  <>
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </>,
);

export const ArrowUpIcon = createIcon(
  'ArrowUpIcon',
  <>
    <path d="M12 19V5" />
    <path d="M5 12l7-7 7 7" />
  </>,
);

export const MoreIcon = createIcon(
  'MoreIcon',
  <>
    <circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" />
  </>,
);

export const CheckIcon = createIcon('CheckIcon', <path d="M5 12.5l4.5 4.5L19 7.5" />);

export const ClockIcon = createIcon(
  'ClockIcon',
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </>,
);

export const CalendarIcon = createIcon(
  'CalendarIcon',
  <>
    <rect x="4" y="5.5" width="16" height="15" rx="2.5" />
    <path d="M4 10.5h16M8.5 3.5v4M15.5 3.5v4" />
  </>,
);

export const LeafIcon = createIcon(
  'LeafIcon',
  <>
    <path d="M19.5 4.5c-8.5 0-14 4.6-14 11 0 2.2 1.3 4 3.3 4 6.2 0 10.7-6.2 10.7-15z" />
    <path d="M5.5 20.5c2.6-5.2 6-8.4 10-10.5" />
  </>,
);

export const LinkIcon = createIcon(
  'LinkIcon',
  <>
    <path d="M10 14a3.8 3.8 0 0 0 5.4 0l3-3a3.8 3.8 0 0 0-5.4-5.4l-1.2 1.2" />
    <path d="M14 10a3.8 3.8 0 0 0-5.4 0l-3 3a3.8 3.8 0 0 0 5.4 5.4l1.2-1.2" />
  </>,
);

export const PencilIcon = createIcon(
  'PencilIcon',
  <>
    <path d="M4.5 19.5h3.6L18.6 9a2 2 0 0 0-2.8-2.8L5.3 16.7l-.8 2.8z" />
    <path d="M13.8 7.2l2.8 2.8" />
  </>,
);

export const CloseIcon = createIcon('CloseIcon', <path d="M6 6l12 12M18 6L6 18" />);

export const QuestionIcon = createIcon(
  'QuestionIcon',
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.6 9.6a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2.9-1.2 1.8" />
    <path d="M12 16.6h.01" />
  </>,
);

export const ChevronLeftIcon = createIcon('ChevronLeftIcon', <path d="M14.5 5.5L8 12l6.5 6.5" />);
export const ChevronRightIcon = createIcon('ChevronRightIcon', <path d="M9.5 5.5L16 12l-6.5 6.5" />);

export const TrashIcon = createIcon(
  'TrashIcon',
  <>
    <path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2L17.5 7" />
    <path d="M10 10.5v5.5M14 10.5v5.5" />
  </>,
);

/** 品牌标识里「归刻」旁边的一笔。 */
export function LeafMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 28 20" width="28" height="20" aria-hidden="true" focusable="false">
      <path d="M2 16.5C9 15 18 9.5 26 3c-3 7.5-9.5 13-17.5 14.2-2.6.4-4.9-.1-6.5-.7z" fill="currentColor" />
    </svg>
  );
}
