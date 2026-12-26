import type { Variants } from 'framer-motion';

/** 全站统一缓动曲线（克制的 ease-out） */
export const EASE = [0.22, 1, 0.36, 1] as const;

/** 单元素上浮入场 */
export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE } },
};

/** 页面容器：带动画完成后的 stagger 子元素 */
export const staggerContainer: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06, delayChildren: 0.04 } },
};

/** 列表项依次浮入 */
export const staggerItem: Variants = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE } },
};

/** 页面路由切换 */
export const pageTransition: Variants = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.3, ease: EASE } },
  exit: { opacity: 0, y: -8, transition: { duration: 0.18, ease: 'easeIn' } },
};

/** 视口内懒触发：滚动到可见时才播放入场 */
export const viewportOnce = { once: true, margin: '-40px' } as const;
