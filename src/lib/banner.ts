import { getWeather, ipOf } from './weather';
import type { Design } from './design';

/**
 * 名片横幅的天气：访客 IP → 高德定位 → 实时天气。
 *
 * 首页左栏和文章页作者卡以前各算各的（文章页甚至写死了一张竖图），
 * 抽到这里以后两边永远同款：同一个城市、同一张晴/云/雨/雪横幅。
 */
export async function bannerWeather(design: Design, request: Request, clientAddress: string) {
  return getWeather(ipOf(request.headers, clientAddress), {
    key: design.amapKey,
    city: design.weatherCity,
    adcode: design.weatherAdcode
  });
}
