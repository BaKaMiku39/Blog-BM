/**
 * 站点身份配置 —— 换域名、换名字、换导航只改这里，不用翻组件。
 *
 * 这里只放「写死的站点信息」；会随环境变化的东西（域名、备案号、社交链接、
 * 功能开关）在 `src/config/env.ts`，由 `.env` 提供。
 */

export type NavKey = 'home' | 'articles' | 'links' | 'about';

export type NavChildIcon = 'archive' | 'folder' | 'hash';

export interface NavChild {
  label: string;
  href: string;
  icon: NavChildIcon;
}

export interface NavItem {
  key: NavKey;
  label: string;
  href: string;
  /** 二级菜单：桌面端悬停/点击展开，≤900px 由页面内的文章视图切换承担 */
  children?: readonly NavChild[];
}

export const site = {
  /** 站点名，顶栏 / 页脚 / RSS / OG 都用它 */
  name: '抹茶蓝忆',
  /** 页脚那句 slogan */
  tagline: '一杯抹茶，一段青春。',
  /** 默认 meta description */
  description: '技术笔记、项目作品与动漫游戏随记。',
  /** 首页 hero 的眉标（日文，配全大写字距排版） */
  kicker: '抹茶と、青い記憶。',

  locale: 'zh-CN',
  ogLocale: 'zh_CN',
  lang: 'zh-CN',

  author: {
    name: 'BaKaMiku',
    avatar: '/images/avatar.webp',
    /** 左栏名片第二行 */
    role: '热爱代码与二次元 · 长期折腾中',
    /** 左栏名片第三行 */
    motto: '用文字收藏思考，用代码创造梦想。',
  },

  /** 文章 / 详情页的默认分享图 */
  ogImage: '/images/hero-spring.webp',
  /** 首页 hero 图，换图改这里（组件里还有 portrait 版本） */
  heroImage: {
    wide: '/images/hero-spring.webp',
    portrait: '/images/hero-spring-portrait.webp',
  },

  /** 浏览器地址栏颜色 */
  themeColor: {
    light: '#f1f6fd',
    dark: '#111a2b',
  },

  /**
   * 头像卡横幅的天气（高德，key 在 `.env` 的 AMAP_KEY）。
   *
   * 正常情况下按访客 IP 定位到城市、查当地天气；下面这组是「定位不到时」的默认值
   * （内网访问、境外 IP、高德接口异常）。换默认城市只改 adcode，
   * adcode 在高德开放平台的「行政区划查询」里能查到，杭州是 330100。
   */
  weather: {
    city: '杭州',
    adcode: '330100',
  },

  /** 顶栏导航。key 只用于高亮匹配，加新页面时在 Base 的 navIcon 里补一个图标 */
  nav: [
    { key: 'home', label: '首页', href: '/' },
    {
      key: 'articles',
      label: '文章',
      href: '/articles',
      children: [
        { label: '归档', href: '/archive', icon: 'archive' },
        { label: '分类', href: '/categories', icon: 'folder' },
        { label: '标签', href: '/tags', icon: 'hash' },
      ],
    },
    { key: 'links', label: '友链', href: '/links' },
    { key: 'about', label: '关于', href: '/about' },
  ] satisfies NavItem[],

  /** 页脚导航（纯文字，不带图标） */
  footerNav: [
    { label: '首页', href: '/' },
    { label: '文章', href: '/articles' },
    { label: '友链', href: '/links' },
    { label: '关于', href: '/about' },
  ],

  /** 萌ICP备（icp.gov.moe）：ACG 圈的自娱备案，纯装饰，不是官方备案 */
  moeIcp: {
    label: '萌ICP备20265539号',
    href: 'https://icp.gov.moe/?keyword=20265539',
  },
} as const;
