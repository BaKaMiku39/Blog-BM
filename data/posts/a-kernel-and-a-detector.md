---
title: '给小米 8 换了一颗内核，然后和一台检测器耗了三天'
description: '从编译内核到暂时绕开：一次把旧手机「洗干净」的完整记录。包括五次编译失败、三次判断失误，以及最后那个比技术更重要的取舍。'
category: 技术笔记
tags:
  - Android
  - 内核
  - 逆向
  - Root
date: '2026-11-11'
cover: ''
badge: ''
draft: false
publishedAt: '2026-11-11T02:40:00.000Z'
updatedAt: ''
---
> 项目地址：[BaKaMiku39/sd845-disguise-kernel](https://github.com/BaKaMiku39/sd845-disguise-kernel)
>
> 内核构建流水线、SUSFS 配置、设备侧脚本都在里面，成品包在 Releases。

抽屉里那台小米 8 已经闲置很久了。某天突然想把它捡起来做点事——不是当备用机，是当成一块可以随便弄坏的实验田。

目标定得很朴素：能 root，能装模块，然后在一款叫 Momo 的环境检测工具面前，看起来像一台没被动过的手机。

结果这件事花了我三天，其中两天半是在和同一个值较劲。

## 先说结论

现在的状态是：日常使用时 Momo 全项通过，没有任何异常条目；但只要打开 USB 调试，就会多出一条「已开启调试模式」，怎么都去不掉。

我试过四种办法去干掉最后这条，全部失败，而且每次失败都伴随着更糟的后果——手机彻底连不上电脑。所以这一轮先绕开它：**把 USB 调试当成一次性开关，用完就关。**这不是终局，只是当前性价比最高的解法。

这篇记录想说的不是「我做到了」，而是「我为什么在这里换了一条路走」。中间那些坑，比结果有用。

## 一、内核：编了五次才过

小米 8 是骁龙 845，内核 4.9.186。这个版本号很关键——它太老了，老到 KernelSU 主线早就不支持。

第一个坑：直接集成主线，编译报 `syscall_fn_t` 未定义。这个类型是 4.17 才引入的，4.9 上根本不存在。

第二个坑更隐蔽。小米这棵树里已经有人塞过 KernelSU 的钩子，函数签名是 `const char __user **`，而新版本要求 `struct filename **`。直接打补丁会出现同名函数重复定义。解决办法是在打补丁**之前**，把树里所有 `ksu_handle_*` 的声明和调用点全部删干净，让内核回到上游 4.9 的形状。

第三个坑：SUSFS 的补丁在 `fs/notify/fdinfo.c` 里引用了 `inotify_mark_user_mask()`，这是 4.19 的函数。4.9 上无解，只能把整个文件从补丁里剔除。

第四个：`fs/proc/cmdline.c` 是小米改过的精简版，补丁的上下文对不上，靠 fuzz 会插到错误的函数里。改成手工插入。

第五个：clang 13 把一堆 `declaration-after-statement` 当错误。加一个编译参数绕过去。

还有一次教训是关于版本的。刷完第一版内核后，模块列表全空、Zygisk 不启动，查了半天才发现是 UAPI 版本不匹配——内核里的 KernelSU 是 6，管理器里的 ksud 是 4。两边必须来自同一个 release。

## 二、让它看起来没被编过

编译通过只是第一步。默认编出来的内核会诚实地告诉所有人：这是在一个叫 `runner@runnervmxxx` 的机器上、从一个带 `.git` 的脏树里编出来的。这些信息全在 `uname -a` 和 `/proc/version` 里。

伪装要做四件事：

- `CONFIG_LOCALVERSION` 设成 `-perf-g3f9c1a7`
- 关掉 `CONFIG_LOCALVERSION_AUTO`，否则会追加 git 描述
- 改 `scripts/setlocalversion`，把 `-dirty` 的输出换成空
- 编译前 `rm -rf .git`，从根上断掉版本信息

再加两条：`KBUILD_BUILD_USER=builder`、`KBUILD_BUILD_HOST=xiaomi`，盖掉 CI 的痕迹；关掉 `CONFIG_IKCONFIG`，否则 `/proc/config.gz` 会把真实编译配置整个吐出来。

最后 `uname -a` 的输出是：

```
Linux localhost 4.9.186-perf-g3f9c1a7 #1 SMP PREEMPT ... (builder@xiaomi)
```

和同机型的原厂内核放在一起，看不出区别。

## 三、SUSFS：让东西在内核层就不存在

SUSFS 是一组内核补丁，做的是「让某些东西在系统调用层面就不存在」。它不是模块，是编进内核的代码，所以没有任何用户态痕迹。

开了这些开关：路径隐藏、挂载隐藏、inode 伪装、内核版本串伪装、cmdline 伪装、符号隐藏、文件读取重定向、内存映射隐藏。

其中最有意思的是最后一个 `SUS_MAP`：按路径隐藏内存映射。这意味着如果哪天真的注入了什么，可以让它在 `/proc/self/maps` 里直接消失。**Java 层的 hook 藏不住**——类结构、方法表都在那儿摆着；但把 so 的映射抹掉，目标读到的就是一个干净的地址空间。

另外还有个坑：SUSFS 的配置不持久化，重启就没了。得用一个开机脚本在 `sys.boot_completed` 之后重新下发一遍。

## 四、和 Momo 的三次交手

前面都还算顺利。真正耗时间的是最后一条检测：**已开启调试模式**。

### 第一次：把模块勾到检测器身上

最直觉的做法——写个 Xposed 模块，hook 掉 `Settings.Global.getInt("adb_enabled")`，让它返回 0，然后把作用域勾到 Momo 上。

结果是这一条没消失，反而多出三条：

```
环境异常
  找到 Zygisk
  发现代码注入
  Zygote 被注入
```

日志里还有一行关键提示：

```
I LSPosed : skip injecting into ...:MahoService2 because it's isolated
```

Momo 的检测逻辑跑在隔离进程里，而 LSPosed 按设计不注入隔离进程。也就是说 hook 根本没落在关键位置，反而把自己的痕迹留在了能被扫描的地方。

**注入即暴露。往检测器进程里塞代码，从一开始就是必输的局。**

### 第二次：改数据源

换个思路。检测器读的终究是 `SettingsProvider` 里的一个值，那就去数据源头改。查了一下：

```
package=com.android.providers.settings  process=system
```

它跑在 `system_server` 里。于是可以只注入系统框架，在数据出口处按调用者身份分流：系统自己读，给真值；别的应用读，给 0。检测器进程里一行我们的代码都没有。

理论上很漂亮。装好、启用、重启，然后——

**手机能正常开机，但 adb 彻底失联了。**

Windows 里只剩 `VID_2717&PID_FF40`，纯 MTP。正常的应该是 `FF48`，带 ADB 接口。设备侧看，`sys.usb.config` 是 `mtp`，`init.svc.adbd` 是 `stopped`。

### 第三、四次：判据越写越细，结果一样

第一版按 uid 放行：system、root、shell 放行，其他伪造。失败。

原因是 `Binder.getCallingUid()` 在非跨进程调用时并不可靠——它返回当前线程上一次 binder 事务残留的值。`system_server` 的线程刚处理完某个应用的请求，接着自己读设置，就会读到那个应用的 uid，被误判成「普通应用」。

第二版加 `pid != myPid` 判断。还是失败——残留的 pid 可能是一个真实存在的应用进程，校验照样通过。

第三版改成读 `/proc/<pid>/cmdline` 比对进程名。逻辑上已经不可能误伤 `system_server`，因为它的 cmdline 就是 `system_server`。启用、重启，adbd 依然不启动。

到这一步我才想明白问题根本不在判据精度上。

### 根因

`UsbDeviceManager` 判断「要不要启动 adbd」，读的是**同一个** `adb_enabled`。

你想让检测器读到 0，可系统自己也靠这个值决定要不要开调试。判据写得再小心，只要有一次误判，系统就以为调试是关的，adbd 永远不启动——而你就此失去了对设备的控制通道。

**这不是技术问题，是选错了目标。** 一个被系统自身依赖的值，本质上不可伪造。

## 五、这一次的答案

想清楚之后，方案就变得很朴素：**平时把 USB 调试关掉。**

调试本来就是临时工具，没人会一直挂着它用手机。需要 adb 时打开，用完关掉。这样在绝大多数时间里，Momo 是全绿的；而那一条，只在你主动开调试的时候出现。

我把这个判断整理成三个问题，后来每次想「伪装」什么东西之前都会先问一遍：

1. **这个值是谁写的，谁在读？** 用 `dumpsys` 把两边都找出来，别只看检测器那一侧。
2. **系统自己有没有依赖它做决策？** 有，就别碰。
3. **伪造失败的代价是什么？** 如果失败会让你失去设备控制权，那就不值得。

按这个标准筛一遍，能做的和不能做的就分得很清楚了。模块目录、`uname`、`cmdline` 这些，系统自己不在乎，随便伪装；`adb_enabled`、`verifiedbootstate` 这类决定系统行为的，碰一次翻一次车。

这一条就先记在待办里。真要继续啃，方向也不在系统服务——要么静态改包，把判断逻辑从目标里拿掉；要么往内核层做，用 `SUS_MAP` 那一套把痕迹藏起来。两条路都比改 `system_server` 重，但至少不会把设备控制权搭进去。

## 六、留下的东西

内核在跑，版本串看起来像原厂，模块全藏住了，Momo 在日常状态下是干净的。这套配置和构建脚本整理成了仓库，[放在 GitHub 上](https://github.com/BaKaMiku39/sd845-disguise-kernel)，刷机包在 Releases 里。放出去其实有点犹豫——里面的补丁对特定内核树依赖太重，换台机器就得重新对一遍 fuzz——但至少过程和坑都写在里面了，能省别人几天。

真正想留下来的其实是那段失败记录。因为它说明了一件比「怎么 hook」更重要的事：

**伪装的上限不取决于你的技术有多深，而取决于你选的那个值，系统自己是不是也在用。**

选对了，几行代码的事；选错了，越努力越接近把自己锁在门外。

## 致谢

这套东西没有一行是从零写起的，全是站在别人的肩膀上搭出来的：

- [KernelSU](https://github.com/tiann/KernelSU) —— 内核级 root 的起点，整个思路的源头
- [BakaSU](https://github.com/Baka-SU/BakaSU)（原 ReSukiSU）—— 实际使用的分支，对 4.9 这种老内核更友好
- [SUSFS](https://gitlab.com/simonpunk/susfs4ksu) —— 内核侧的隐藏补丁，`SUS_MAP` 那套机制是真的强
- [小米开源内核](https://github.com/MiCode/Xiaomi_Kernel_OpenSource) —— dipper 的源码基线
- [AnyKernel3](https://github.com/osm0sis/AnyKernel3) —— 把 `Image.gz-dtb` 打成可刷 zip
- [Zygisk Next](https://github.com/Dr-TSNG/ZygiskNext)、[LSPosed](https://github.com/LSPosed/LSPosed)、[Hide My Applist](https://github.com/Dr-TSNG/Hide-My-Applist) —— 框架层三件套
- [Momo](https://github.com/vvb2060/Mahoshojo) —— 被我折腾了三天的对手，也是最好的验收标准

还有 jadx、apktool、Termux 这些工具。平时不觉得，真到要拆一个 APK、在手机上跑一条命令的时候，才知道少了它们寸步难行。

如果哪里漏了谁的功劳，那一定是我的疏忽，说一声我补上。
