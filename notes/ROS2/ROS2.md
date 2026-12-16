# ROS2

> 这个文档用来记录 ROS2 的底层机制，不写 API 流水账，重点回答：
> **一次 publish()，底层到底发生了什么？数据在网络上到底是什么样子？**

---

## 目录

- [1. Topic](#1-topic)
  - [1.1 先给结论](#11-先给结论)
  - [1.2 ROS2 Topic 到底是什么](#12-ros2-topic-到底是什么)
    - [1.2.1 ROS2 层看到的是 Topic](#121-ros2-层看到的是-topic)
    - [1.2.2 DDS 层看到的是 Topic + DataWriter + DataReader](#122-dds-层看到的是-topic-datawriter-datareader)
    - [1.2.3 Topic 名字在 DDS 里可能不是原样](#123-topic-名字在-dds-里可能不是原样)
  - [1.3 从 publish 到网口：完整链路](#13-从-publish-到网口完整链路)
    - [1.3.1 用户层](#131-用户层)
    - [1.3.2 rosidl 类型支持：消息变字节](#132-rosidl-类型支持消息变字节)
    - [1.3.3 rmw：ROS 中间件抽象层](#133-rmwros-中间件抽象层)
    - [1.3.4 DDS DataWriter.write()](#134-dds-datawriterwrite)
    - [1.3.5 RTPS：把 sample 变成协议报文](#135-rtps把-sample-变成协议报文)
    - [1.3.6 传输层](#136-传输层)
  - [1.4 Discovery：发布者和订阅者怎么找到彼此](#14-discovery发布者和订阅者怎么找到彼此)
    - [1.4.1 发现分两层](#141-发现分两层)
    - [1.4.2 QoS 不兼容会怎样](#142-qos-不兼容会怎样)
    - [1.4.3 Discovery 本身也走网络](#143-discovery-本身也走网络)
  - [1.5 DDS / RTPS 这一层到底做什么](#15-dds-rtps-这一层到底做什么)
    - [1.5.1 DDS 负责语义](#151-dds-负责语义)
    - [1.5.2 RTPS 负责线上协议](#152-rtps-负责线上协议)
  - [1.6 CDR 序列化：消息变成字节](#16-cdr-序列化消息变成字节)
    - [1.6.1 CDR 是什么](#161-cdr-是什么)
    - [1.6.2 Encapsulation Header](#162-encapsulation-header)
    - [1.6.3 对齐规则](#163-对齐规则)
  - [1.7 具体例子：/cmd_vel 发一个 Twist](#17-具体例子cmd_vel-发一个-twist)
    - [1.7.1 Twist 的字段](#171-twist-的字段)
    - [1.7.2 CDR payload](#172-cdr-payload)
    - [1.7.3 如果换成 TwistStamped](#173-如果换成-twiststamped)
  - [1.8 QoS：决定数据到底怎么送](#18-qos决定数据到底怎么送)
    - [1.8.1 Reliability](#181-reliability)
    - [1.8.2 History](#182-history)
    - [1.8.3 Durability](#183-durability)
    - [1.8.4 Deadline / Lifespan / Liveliness](#184-deadline-lifespan-liveliness)
  - [1.9 一台机器内不一定走真实网络](#19-一台机器内不一定走真实网络)
    - [1.9.1 同进程：Intra-process](#191-同进程intra-process)
    - [1.9.2 不同进程同机器：Shared Memory](#192-不同进程同机器shared-memory)
    - [1.9.3 不同机器：UDP/IP](#193-不同机器udpip)
  - [1.10 大消息会分片：DATA_FRAG](#110-大消息会分片data_frag)
  - [1.11 抓包时你会看到什么](#111-抓包时你会看到什么)
    - [1.11.1 报文层次](#1111-报文层次)
    - [1.11.2 RTPS Header](#1112-rtps-header)
    - [1.11.3 DATA Submessage](#1113-data-submessage)
    - [1.11.4 Wireshark](#1114-wireshark)
  - [1.12 常见误解](#112-常见误解)
  - [1.13 调试与观察工具](#113-调试与观察工具)
  - [1.14 一句话总结](#114-一句话总结)

---


## 1. Topic

### 1.1 先给结论

ROS2 里 `ros2 topic pub /cmd_vel geometry_msgs/msg/Twist ...` 并不是“ROS 自己开一个 socket 把字符串发过去”。

真实链路大致是：

```text
用户代码 publish(msg)
    ↓
rclcpp / rclpy
    ↓
rcl（ROS 公共层）
    ↓
rosidl 类型支持：把 msg 序列化成 CDR 字节
    ↓
rmw（ROS Middleware 接口）
    ↓
DDS DataWriter.write(sample)
    ↓
RTPS 协议封装成 DATA / DATA_FRAG submessage
    ↓
UDP/IP、共享内存、进程内零拷贝等传输
    ↓
对端 DDS DataReader → rmw → rcl → 用户 callback
```

所以一句话：

> **ROS2 topic 的底层是 DDS 的 pub/sub：消息被序列化成 CDR 字节，放进 RTPS DATA 报文，通过 DDS 选择的传输方式送到匹配的 DataReader。**

---

### 1.2 ROS2 Topic 到底是什么

#### 1.2.1 ROS2 层看到的是 Topic

用户写：

```cpp
auto pub = node->create_publisher<geometry_msgs::msg::Twist>("/cmd_vel", 10);
pub->publish(msg);
```

ROS2 概念里：

- 一个节点发布 `/cmd_vel`
- 消息类型是 `geometry_msgs/msg/Twist`
- QoS depth = 10

#### 1.2.2 DDS 层看到的是 Topic + DataWriter + DataReader

ROS2 概念到 DDS 概念大致对应如下：

| ROS2 概念 | DDS 概念 | 说明 |
|---|---|---|
| Context / Domain | DomainParticipant | 通常一个 ROS Domain 对应一个 DDS Domain |
| Node | rcl 层对象 | Node 不是 DDS 的最小通信单元 |
| Publisher | DataWriter | 真正写数据的是 DataWriter |
| Subscription | DataReader | 真正收数据的是 DataReader |
| Topic | DDS Topic | 名字和类型用于匹配 |
| Message | DDS sample | 真正传输的样本 |
| QoS | DDS QoS | Reliability / Durability / History 等 |

注意：**ROS2 的 Publisher 不是直接发 socket**。它最终对应一个 DDS `DataWriter`。

#### 1.2.3 Topic 名字在 DDS 里可能不是原样

ROS2 默认 RMW 下，DDS topic 名字通常会带前缀，例如：

```text
ROS2 topic:   /cmd_vel
DDS topic:    rt/cmd_vel
DDS type:     geometry_msgs::msg::dds_::Twist_
```

不同 RMW 实现细节可能不同，但大体是“ROS 名 → DDS 名/类型名”的映射。

---

### 1.3 从 publish 到网口：完整链路

假设你发布一个 `Twist` 到 `/cmd_vel`。

#### 1.3.1 用户层

```cpp
geometry_msgs::msg::Twist msg;
msg.linear.x = 1.0;
pub->publish(msg);
```

这一步只是调用 `rclcpp::Publisher::publish()`。

#### 1.3.2 rosidl 类型支持：消息变字节

`geometry_msgs/msg/Twist` 的 `.msg` 定义是：

```text
Vector3 linear
Vector3 angular
```

而 `Vector3` 是：

```text
float64 x
float64 y
float64 z
```

所以 `Twist` 实际有 6 个 `double`：

```text
linear.x, linear.y, linear.z,
angular.x, angular.y, angular.z
```

DDS 不能直接“理解 C++ 对象”，所以要把结构体按 IDL 定义序列化成字节。ROS2 用的是 **CDR（Common Data Representation）**。

#### 1.3.3 rmw：ROS 中间件抽象层

`rmw`（ROS Middleware）是 ROS2 对底层 DDS 实现的抽象：

- `rmw_fastrtps_cpp`：Fast DDS
- `rmw_cyclonedds_cpp`：Cyclone DDS
- `rmw_iceoryx_cpp`：Iceoryx，主要用于进程内/共享内存零拷贝

用户代码不直接依赖某个 DDS，而是依赖 rmw 接口。

#### 1.3.4 DDS DataWriter.write()

序列化后的 sample 交给 DDS `DataWriter.write()`。

DDS 在这一层处理：

- QoS；
- 匹配到的 DataReader；
- 序列号；
- 可靠性重传；
- 历史缓存；
- 是否瞬时本地持久化；
- 是否分片。

#### 1.3.5 RTPS：把 sample 变成协议报文

DDSI-RTPS 是 DDS 的线上协议。它把数据封装成 RTPS Message：

```text
RTPS Header
Submessage 1: DATA 或 DATA_FRAG
Submessage 2: HEARTBEAT / ACKNACK / GAP ...（视 QoS 而定）
```

真正承载 topic 数据的是 `DATA` submessage。

#### 1.3.6 传输层

常见传输：

- UDPv4 / UDPv6；
- Shared Memory；
- TCP（部分 DDS 支持）；
- 进程内零拷贝。

所以很多时候你抓的是 UDP 包，不是 TCP 包。ROS2 topic 默认不是 TCP 流。

---

### 1.4 Discovery：发布者和订阅者怎么找到彼此

ROS2 没有 ROS1 的 master。DDS 自己有发现机制。

#### 1.4.1 发现分两层

| 层次 | 作用 |
|---|---|
| Participant Discovery | 发现“网络上有哪些 DDS 参与者” |
| Endpoint Discovery | 发现“谁发布/订阅哪个 Topic，类型是什么，QoS 是什么” |

只有满足下面条件的 Publisher 和 Subscription 才会匹配：

1. Topic 名字一致；
2. 类型兼容；
3. QoS 兼容。

#### 1.4.2 QoS 不兼容会怎样

比如：

- Publisher 是 `best_effort`
- Subscription 要求 `reliable`

那么它们**不会建立匹配**。表现为：

```bash
ros2 topic echo /cmd_vel
```

看不到数据，但发布端也没有报错。

这就是 ROS2 调试里最常见的问题之一。

#### 1.4.3 Discovery 本身也走网络

Discovery 报文也是 RTPS 报文。它会通过组播或 Discovery Server 交换参与者和端点信息。

常见模式：

- **SPDP / SEDP**：Simple Discovery，默认组播发现；
- **Discovery Server**：集中发现，减少组播风暴；
- **静态发现**：提前配置已知参与者。

---

### 1.5 DDS / RTPS 这一层到底做什么

#### 1.5.1 DDS 负责语义

DDS 负责：

- publisher / subscriber 模型；
- QoS；
- topic 和类型系统；
- 数据缓存；
- discovery；
- 可靠性；
- 生命周期。

#### 1.5.2 RTPS 负责线上协议

RTPS 负责：

- 报文头；
- GUID；
- writer/reader entity id；
- sequence number；
- DATA / DATA_FRAG；
- HEARTBEAT；
- ACKNACK；
- GAP；
- 时间戳等。

**RTPS 不知道你的消息结构是什么**。它只把消息当作一串 opaque bytes，也就是 `SerializedPayload`。

消息结构由上层 CDR + IDL 决定。

---

### 1.6 CDR 序列化：消息变成字节

#### 1.6.1 CDR 是什么

CDR 是 OMG 定义的二进制表示格式。它解决：

- 字段顺序；
- 字节序；
- 对齐；
- 结构体嵌套；
- 数组/序列/字符串长度。

ROS2 的 `rosidl` 根据 `.msg` 生成类型支持代码，把 C++/Python 消息对象编码成 CDR 字节。

#### 1.6.2 Encapsulation Header

CDR payload 开头有 4 字节头部：

```text
+--------+--------+--------+--------+
| Rep ID          | Options         |
+--------+--------+--------+--------+
| ~ serialized fields ~               |
```

常见：

- `Rep ID = 0x0001`：CDR Little Endian
- `Rep ID = 0x0000`：CDR Big Endian
- Options 通常是 0

所以一个小消息的 `SerializedPayload` 至少包含：

```text
4 字节 CDR 头 + 消息字段字节
```

#### 1.6.3 对齐规则

CDR 会对齐基本类型：

| 类型 | 对齐 |
|---|---:|
| uint8 / int8 / char | 1 |
| int16 / uint16 | 2 |
| int32 / uint32 / float32 | 4 |
| int64 / uint64 / float64 | 8 |
| string | 先 4 字节长度，再字符数据，再补齐到 4 |

如果结构体中有 `double`，前面可能会插入 padding，让它落在 8 字节边界。

这就是为什么同样的逻辑字段，不同语言/不同定义顺序可能产生不同长度的 payload。

---

### 1.7 具体例子：/cmd_vel 发一个 Twist

#### 1.7.1 Twist 的字段

```text
geometry_msgs/msg/Twist
  Vector3 linear
  Vector3 angular

geometry_msgs/msg/Vector3
  float64 x
  float64 y
  float64 z
```

所以逻辑上：

```text
Twist = [
  linear.x  float64,
  linear.y  float64,
  linear.z  float64,
  angular.x float64,
  angular.y float64,
  angular.z float64,
]
```

6 个 `float64`：

```text
6 × 8 = 48 字节
```

#### 1.7.2 CDR payload

如果发布：

```cpp
msg.linear.x = 1.0;
```

payload 大致是：

```text
01 00 00 00                      # CDR header: little endian
00 00 00 00 00 00 F0 3F          # linear.x = 1.0 (double LE)
00 00 00 00 00 00 00 00          # linear.y = 0.0
00 00 00 00 00 00 00 00          # linear.z = 0.0
00 00 00 00 00 00 00 00          # angular.x = 0.0
00 00 00 00 00 00 00 00          # angular.y = 0.0
00 00 00 00 00 00 00 00          # angular.z = 0.0
```

总长度：

```text
4 + 48 = 52 字节
```

注意这只是 `SerializedPayload`，不包括：

- 以太网头；
- IP 头；
- UDP 头；
- RTPS Header；
- DATA submessage header；
- DDS 其他控制字段。

#### 1.7.3 如果换成 TwistStamped

`TwistStamped = Header + Twist`。

`Header` 包含：

- `builtin_interfaces/Time stamp`：sec(int32) + nanosec(uint32)，8 字节；
- `string frame_id`：4 字节长度 + 字符 + padding。

如果 `frame_id = "base_link"`（9 个字符），字符串部分占：

```text
4 + 9 + 3 padding = 16 字节
```

Header 总计：

```text
8 + 16 = 24 字节
```

Twist 48 字节，所以 body：

```text
24 + 48 = 72 字节
```

payload：

```text
4 + 72 = 76 字节
```

这说明：**消息类型定义直接决定线上字节数**。

---

### 1.8 QoS：决定数据到底怎么送

ROS2 topic 不是“发出去就完事”。QoS 决定了 DDS 怎么送。

#### 1.8.1 Reliability

| QoS | 行为 |
|---|---|
| `best_effort` | 尽量发，丢包不重传，延迟低 |
| `reliable` | 接收端通过 ACKNACK 请求重传，尽量不丢 |

`reliable` 下会看到 RTPS 的 `HEARTBEAT`、`ACKNACK`、`GAP` 等控制 submessages。

#### 1.8.2 History

| QoS | 行为 |
|---|---|
| `keep_last(depth)` | 只保留最近 N 个样本 |
| `keep_all` | 保留所有样本，受资源限制 |

发布端和订阅端都有自己的历史缓存。

#### 1.8.3 Durability

| QoS | 行为 |
|---|---|
| `volatile` | 新订阅者只收订阅之后的数据 |
| `transient_local` | 新订阅者可以收到最后一条“历史样本” |

`transient_local` 常用于 `/robot_description`、地图、静态配置等。

#### 1.8.4 Deadline / Lifespan / Liveliness

| QoS | 含义 |
|---|---|
| Deadline | 期望多久来一条消息 |
| Lifespan | 样本多久后过期 |
| Liveliness | 发布者是否还活着 |

Velodyne/LiDAR 实时流常用 best_effort + keep_last，避免历史积压导致延迟。

---

### 1.9 一台机器内不一定走真实网络

如果你在同一台机器、同一进程里通信，实际链路可能不同。

#### 1.9.1 同进程：Intra-process

ROS2 可以开启 intra-process communication：

- 不走完整 CDR；
- 不走 UDP；
- 直接传指针或共享对象；
- 延迟最低。

这时你抓网卡可能看不到 `/cmd_vel` 数据。

#### 1.9.2 不同进程同机器：Shared Memory

Fast DDS / Cyclone DDS 可使用共享内存传输：

- 仍走 DDS/RTPS 语义；
- 数据不经过真实网卡；
- Wireshark 抓不到 UDP 包。

#### 1.9.3 不同机器：UDP/IP

跨机器时，通常走 UDP/IP。此时抓包能看到 RTPS DATA。

所以“topic 底层就是 UDP 包”只对跨机器或非共享内存路径成立。

---

### 1.10 大消息会分片：DATA_FRAG

小消息用 `DATA`，大消息可能用 `DATA_FRAG`。

典型大消息：

- `sensor_msgs/msg/Image`
- `sensor_msgs/msg/PointCloud2`
- 大尺寸 occupancy grid

DDS 会根据传输 MTU、配置和数据大小把 sample 拆成多个 fragment：

```text
DATA_FRAG #1
DATA_FRAG #2
DATA_FRAG #3
...
```

接收端按 sample id + fragment id 重组。

所以抓大图 topic 时，不要以为一个 UDP 包就是一帧图像。

---

### 1.11 抓包时你会看到什么

#### 1.11.1 报文层次

典型跨机器 UDP 包：

```text
Ethernet II
  IPv4
    UDP
      RTPS Message
        RTPS Header
        DATA Submessage
          SerializedPayload
            4-byte CDR Header
            message fields
```

#### 1.11.2 RTPS Header

长度通常 16 字节，包含：

- magic：`RTPS`
- protocol version；
- vendor id；
- GUID prefix。

GUID 用来标识 DDS participant/endpoint。

#### 1.11.3 DATA Submessage

DATA submessage 里包含：

- writer entity id；
- reader entity id；
- sequence number；
- serialized payload。

sequence number 对 reliability 很重要，接收端靠它判断丢包和乱序。

#### 1.11.4 Wireshark

Wireshark 有 DDS/RTPS 解析能力，可以看到：

- Discovery 报文；
- DATA；
- DATA_FRAG；
- HEARTBEAT；
- ACKNACK；
- topic 名字；
- type 名字；
- CDR payload。

如果 Wireshark 解析不出 topic 名，也可能是因为走了共享内存或 intra-process。

---

### 1.12 常见误解

#### 误解 1：Topic 是 TCP 流

不是。默认常见路径是 UDP + RTPS，不是 TCP 长连接。

#### 误解 2：ROS2 还有一个 master

没有。DDS 自己做 discovery。

#### 误解 3：Publisher 直接连接 Subscriber

不直接。Publisher 对应 DataWriter，Subscriber 对应 DataReader，由 DDS 根据 topic/type/QoS 匹配。

#### 误解 4：抓到 DATA 就是完整消息

小消息通常是，大消息可能是 `DATA_FRAG`。

#### 误解 5：CDR payload 就是完整网络包

不是。CDR payload 只是 RTPS DATA 里的样本数据。

#### 误解 6：QoS 只影响可靠性

QoS 还影响历史缓存、新订阅者是否拿历史数据、样本过期、deadline、liveliness 等。

#### 误解 7：ros2 topic echo 看不到就是发布端坏了

也可能是 QoS 不匹配、类型不一致、domain id 不同、RMW 不兼容或走了不匹配的 network interface。

---

### 1.13 调试与观察工具

```bash
# 看 topic 列表
ros2 topic list

# 看消息类型
ros2 topic type /cmd_vel

# 看接口定义
ros2 interface show geometry_msgs/msg/Twist

# 看发布频率
ros2 topic hz /cmd_vel

# 看带宽
ros2 topic bw /cmd_vel

# 看节点和端点
ros2 node list
ros2 node info /some_node

# 指定 RMW
export RMW_IMPLEMENTATION=rmw_fastrtps_cpp
# 或
export RMW_IMPLEMENTATION=rmw_cyclonedds_cpp
```

底层抓包：

```bash
sudo tcpdump -i any udp -vv -XX
```

Wireshark 过滤：

```text
rtps
```

或者按 UDP 端口/主机过滤后再看 RTPS。

---

### 1.14 一句话总结

> **ROS2 topic 的底层不是“ROS 自己发消息”，而是：rosidl 把消息 CDR 序列化成字节，rmw 把它交给 DDS DataWriter，DDS 按 QoS 和 discovery 结果通过 RTPS DATA/DATA_FRAG 发给匹配的 DataReader；跨机器时通常表现为 UDP/IP 包，同进程/同机器则可能走共享内存或零拷贝。**
