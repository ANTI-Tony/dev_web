// 由 packages/contracts/scripts/generate.ts 生成，不要手改。运行 npm run contracts:generate 更新。

export const openapiDocument: Record<string, unknown> = {
  "openapi": "3.1.0",
  "info": {
    "title": "damox.dev API",
    "version": "1.0.1",
    "description": "damox.dev 小模型社区的 HTTP/JSON 接口。\n\n通用约定：\n- 资源 ID 是稳定的 UUID；时间一律为 UTC 的 ISO 8601 字符串。\n- 每个响应都带 `X-Request-Id`；错误响应体里也有 `requestId`。\n- 列表使用游标分页：把上一页的 `nextCursor` 原样传回 `cursor`。\n- 写请求可带 `Idempotency-Key`（标注了该请求头的接口）；修改类请求用 `If-Match` 携带版本戳。\n- 浏览器会话使用 Secure、HttpOnly 的 Cookie；写请求校验 `Origin`，跨站请求会被拒绝。\n- 错误：401 需要登录，403 无权，404 不存在或不可见，409 并发冲突，410 已下架，413 超限，422 内容无效，429 限流并在 `Retry-After` 给出重试提示。"
  },
  "servers": [
    {
      "url": "/api/v1",
      "description": "与网页同源"
    }
  ],
  "tags": [
    {
      "name": "元信息",
      "description": "公开的运行配置与契约文档"
    },
    {
      "name": "登录",
      "description": "第三方登录、注册与会话"
    },
    {
      "name": "用户",
      "description": "个人资料与本人数据"
    },
    {
      "name": "仓库",
      "description": "搜索、详情、创建、维护与星标"
    },
    {
      "name": "版本",
      "description": "草稿、发布与版本清单"
    },
    {
      "name": "上传",
      "description": "分片直传：预留配额、签名、完成与中止"
    },
    {
      "name": "下载",
      "description": "短期下载授权"
    },
    {
      "name": "举报",
      "description": "举报与权利人联系渠道"
    },
    {
      "name": "管理",
      "description": "举报队列、下架与恢复、冻结、配额与审计"
    }
  ],
  "paths": {
    "/meta": {
      "get": {
        "operationId": "getMeta",
        "tags": [
          "元信息"
        ],
        "summary": "运行配置：已开放的功能、登录方式与限额",
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Meta"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": []
      }
    },
    "/auth/login/{provider}": {
      "get": {
        "operationId": "startLogin",
        "tags": [
          "登录"
        ],
        "summary": "跳转到登录方的授权页",
        "parameters": [
          {
            "name": "provider",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 40
            },
            "description": "登录方的标识，取自运行配置里的 authProviders。"
          },
          {
            "name": "returnTo",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 512
            },
            "description": "登录完成后回到的站内路径。"
          }
        ],
        "responses": {
          "302": {
            "description": "跳转",
            "headers": {
              "Location": {
                "schema": {
                  "type": "string"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": []
      }
    },
    "/auth/callback/{provider}": {
      "get": {
        "operationId": "authCallback",
        "tags": [
          "登录"
        ],
        "summary": "登录方回调：建立会话后跳回网页",
        "parameters": [
          {
            "name": "provider",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 40
            },
            "description": "登录方的标识，取自运行配置里的 authProviders。"
          },
          {
            "name": "code",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 2048
            },
            "description": "登录方给出的授权码。"
          },
          {
            "name": "state",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 512
            },
            "description": "发起登录时生成的随机值，原样带回。"
          },
          {
            "name": "error",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 200
            },
            "description": "登录方给出的错误代码。"
          },
          {
            "name": "error_description",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 1000
            },
            "description": "登录方给出的错误说明。"
          }
        ],
        "responses": {
          "302": {
            "description": "跳转",
            "headers": {
              "Location": {
                "schema": {
                  "type": "string"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": []
      }
    },
    "/session": {
      "get": {
        "operationId": "getSession",
        "tags": [
          "登录"
        ],
        "summary": "当前会话状态",
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/SessionInfo"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/auth/signup": {
      "post": {
        "operationId": "signup",
        "tags": [
          "登录"
        ],
        "summary": "首次登录后选定用户名并同意条款，完成注册",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/SignupRequest"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Me"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/auth/logout": {
      "post": {
        "operationId": "logout",
        "tags": [
          "登录"
        ],
        "summary": "退出登录",
        "responses": {
          "204": {
            "description": "成功，无返回内容",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/me": {
      "get": {
        "operationId": "getMe",
        "tags": [
          "用户"
        ],
        "summary": "本人资料与配额",
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Me"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      },
      "patch": {
        "operationId": "updateMe",
        "tags": [
          "用户"
        ],
        "summary": "修改显示名称与简介",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/UpdateProfileRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Me"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/me/deletion": {
      "post": {
        "operationId": "deleteMe",
        "tags": [
          "用户"
        ],
        "summary": "删除账号",
        "description": "删除本人账号：立即退出所有会话，名下仓库下线并进入回收期，星标与登录身份一并清除。不可撤销。",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/DeleteAccountRequest"
              }
            }
          }
        },
        "responses": {
          "204": {
            "description": "成功，无返回内容",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/me/repos": {
      "get": {
        "operationId": "listMyRepos",
        "tags": [
          "用户"
        ],
        "summary": "本人的仓库，包含尚未发布的草稿",
        "parameters": [
          {
            "name": "cursor",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 512
            },
            "description": "上一页返回的 nextCursor，原样传回；不传则从第一页开始。"
          },
          {
            "name": "limit",
            "in": "query",
            "required": false,
            "schema": {
              "default": 20,
              "type": "integer",
              "minimum": 1,
              "maximum": 50
            },
            "description": "每页条数。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/RepoPage"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/me/stars": {
      "get": {
        "operationId": "listMyStars",
        "tags": [
          "用户"
        ],
        "summary": "本人的收藏，按收藏时间倒序；换设备后一致",
        "parameters": [
          {
            "name": "cursor",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 512
            },
            "description": "上一页返回的 nextCursor，原样传回；不传则从第一页开始。"
          },
          {
            "name": "limit",
            "in": "query",
            "required": false,
            "schema": {
              "default": 20,
              "type": "integer",
              "minimum": 1,
              "maximum": 50
            },
            "description": "每页条数。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/RepoPage"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/users/{handle}": {
      "get": {
        "operationId": "getUser",
        "tags": [
          "用户"
        ],
        "summary": "公开的个人主页信息",
        "parameters": [
          {
            "name": "handle",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 39
            },
            "description": "用户名。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/UserProfile"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": []
      }
    },
    "/repos": {
      "get": {
        "operationId": "listRepos",
        "tags": [
          "仓库"
        ],
        "summary": "搜索、筛选与分页浏览公开仓库",
        "parameters": [
          {
            "name": "q",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 200
            },
            "description": "搜索词：匹配用户名、仓库名和用途。多个词用空格分隔，需全部命中。"
          },
          {
            "name": "task",
            "in": "query",
            "required": false,
            "schema": {
              "$ref": "#/components/schemas/TaskId"
            },
            "description": "只看这个任务标签。"
          },
          {
            "name": "format",
            "in": "query",
            "required": false,
            "schema": {
              "$ref": "#/components/schemas/WeightFormat"
            },
            "description": "只看包含这种权重格式的。"
          },
          {
            "name": "license",
            "in": "query",
            "required": false,
            "schema": {
              "$ref": "#/components/schemas/LicenseId"
            },
            "description": "只看使用这个许可证的。"
          },
          {
            "name": "owner",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 39
            },
            "description": "只看某个用户名下的公开仓库。"
          },
          {
            "name": "sort",
            "in": "query",
            "required": false,
            "schema": {
              "default": "updated",
              "type": "string",
              "enum": [
                "updated",
                "stars"
              ]
            },
            "description": "排序：updated 最近发布的在前；stars 星标多的在前。"
          },
          {
            "name": "cursor",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 512
            },
            "description": "上一页返回的 nextCursor，原样传回；不传则从第一页开始。"
          },
          {
            "name": "limit",
            "in": "query",
            "required": false,
            "schema": {
              "default": 20,
              "type": "integer",
              "minimum": 1,
              "maximum": 50
            },
            "description": "每页条数。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/RepoPage"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      },
      "post": {
        "operationId": "createRepo",
        "tags": [
          "仓库"
        ],
        "summary": "创建仓库",
        "parameters": [
          {
            "$ref": "#/components/parameters/IdempotencyKey"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/CreateRepoRequest"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/RepoDetail"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "413": {
            "description": "超出限额",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/repos/{owner}/{slug}": {
      "get": {
        "operationId": "getRepo",
        "tags": [
          "仓库"
        ],
        "summary": "仓库详情与最新版本引用",
        "parameters": [
          {
            "name": "owner",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 39
            },
            "description": "发布者的用户名。"
          },
          {
            "name": "slug",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 100
            },
            "description": "仓库的规范名（网址里的名字，不区分大小写）。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/RepoDetail"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "410": {
            "description": "已下架或已撤下",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/repos/{id}": {
      "patch": {
        "operationId": "updateRepo",
        "tags": [
          "仓库"
        ],
        "summary": "修改仓库用途与任务标签",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "仓库 ID。"
          },
          {
            "$ref": "#/components/parameters/IfMatch"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/UpdateRepoRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/RepoDetail"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      },
      "delete": {
        "operationId": "deleteRepo",
        "tags": [
          "仓库"
        ],
        "summary": "删除仓库（软删除）",
        "description": "立即停止新的下载授权并从搜索中移除；文件在回收期满后清除。已签出的短期链接可能持续到过期。",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "仓库 ID。"
          }
        ],
        "responses": {
          "204": {
            "description": "成功，无返回内容",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/repos/{id}/star": {
      "put": {
        "operationId": "starRepo",
        "tags": [
          "仓库"
        ],
        "summary": "点星。对同一用户幂等",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "仓库 ID。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/StarState"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "410": {
            "description": "已下架或已撤下",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      },
      "delete": {
        "operationId": "unstarRepo",
        "tags": [
          "仓库"
        ],
        "summary": "取消星标。对同一用户幂等",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "仓库 ID。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/StarState"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "410": {
            "description": "已下架或已撤下",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/repos/{owner}/{slug}/releases": {
      "get": {
        "operationId": "listReleases",
        "tags": [
          "版本"
        ],
        "summary": "仓库的已发布版本，按发布时间倒序",
        "parameters": [
          {
            "name": "owner",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 39
            },
            "description": "发布者的用户名。"
          },
          {
            "name": "slug",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 100
            },
            "description": "仓库的规范名（网址里的名字，不区分大小写）。"
          },
          {
            "name": "cursor",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 512
            },
            "description": "上一页返回的 nextCursor，原样传回；不传则从第一页开始。"
          },
          {
            "name": "limit",
            "in": "query",
            "required": false,
            "schema": {
              "default": 20,
              "type": "integer",
              "minimum": 1,
              "maximum": 50
            },
            "description": "每页条数。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ReleasePage"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "410": {
            "description": "已下架或已撤下",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/repos/{owner}/{slug}/releases/{version}": {
      "get": {
        "operationId": "getReleaseByVersion",
        "tags": [
          "版本"
        ],
        "summary": "按版本号读取版本",
        "parameters": [
          {
            "name": "owner",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 39
            },
            "description": "发布者的用户名。"
          },
          {
            "name": "slug",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 100
            },
            "description": "仓库的规范名（网址里的名字，不区分大小写）。"
          },
          {
            "name": "version",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64
            },
            "description": "版本号。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ReleaseDetail"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "410": {
            "description": "已下架或已撤下",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/repos/{id}/releases": {
      "post": {
        "operationId": "createRelease",
        "tags": [
          "版本"
        ],
        "summary": "新建草稿。每个仓库同时只有一份草稿",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "仓库 ID。"
          },
          {
            "$ref": "#/components/parameters/IdempotencyKey"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/CreateReleaseRequest"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ReleaseDetail"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/releases/{id}": {
      "get": {
        "operationId": "getRelease",
        "tags": [
          "版本"
        ],
        "summary": "读取版本：清单、模型卡与文件检查状态",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ReleaseDetail"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "410": {
            "description": "已下架或已撤下",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      },
      "patch": {
        "operationId": "updateRelease",
        "tags": [
          "版本"
        ],
        "summary": "修改草稿的版本号、许可证与模型卡",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          },
          {
            "$ref": "#/components/parameters/IfMatch"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/UpdateReleaseRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ReleaseDetail"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      },
      "delete": {
        "operationId": "deleteRelease",
        "tags": [
          "版本"
        ],
        "summary": "删除草稿，或撤下自己已发布的版本",
        "description": "撤下已发布版本后，版本号不能再次使用，原版本页显示为已撤下。",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          }
        ],
        "responses": {
          "204": {
            "description": "成功，无返回内容",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/releases/{id}/manifest": {
      "get": {
        "operationId": "getManifest",
        "tags": [
          "版本"
        ],
        "summary": "已发布版本的固定清单",
        "description": "清单不含下载地址；下载地址通过下载授权接口另行获取。",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Manifest"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "410": {
            "description": "已下架或已撤下",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/releases/{id}/publish": {
      "post": {
        "operationId": "publishRelease",
        "tags": [
          "版本"
        ],
        "summary": "发布草稿",
        "description": "所有文件通过校验后原子发布：写入清单、切换状态并更新最新版本指针。重试返回同一个版本。",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          },
          {
            "$ref": "#/components/parameters/IdempotencyKey"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/PublishRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ReleaseDetail"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "413": {
            "description": "超出限额",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/releases/{id}/files/{fileId}": {
      "delete": {
        "operationId": "deleteReleaseFile",
        "tags": [
          "版本"
        ],
        "summary": "从草稿里移除一个文件",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          },
          {
            "name": "fileId",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "文件 ID。"
          }
        ],
        "responses": {
          "204": {
            "description": "成功，无返回内容",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/releases/{id}/uploads": {
      "post": {
        "operationId": "createUpload",
        "tags": [
          "上传"
        ],
        "summary": "声明一个文件并预留配额，返回上传会话",
        "description": "校验写权限、规范文件路径与大小，并在同一事务内预留配额。相同的 Idempotency-Key 返回已有会话。仓库内已有相同内容时直接复用（状态码 200，reused 为 true）。",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          },
          {
            "$ref": "#/components/parameters/IdempotencyKey"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/CreateUploadRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateUploadResponse"
                }
              }
            }
          },
          "201": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateUploadResponse"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "413": {
            "description": "超出限额",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/uploads/{id}": {
      "get": {
        "operationId": "getUpload",
        "tags": [
          "上传"
        ],
        "summary": "恢复会话：状态与对象存储上已有的分片",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "上传会话 ID。"
          },
          {
            "name": "partsCursor",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 16
            },
            "description": "上一页返回的 nextPartsCursor。"
          },
          {
            "name": "partsLimit",
            "in": "query",
            "required": false,
            "schema": {
              "default": 1000,
              "type": "integer",
              "minimum": 1,
              "maximum": 1000
            },
            "description": "一次最多返回多少个已传分片。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/UploadSession"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      },
      "delete": {
        "operationId": "abortUpload",
        "tags": [
          "上传"
        ],
        "summary": "中止上传并释放预留的配额。重复调用结果相同",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "上传会话 ID。"
          }
        ],
        "responses": {
          "204": {
            "description": "成功，无返回内容",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/uploads/{id}/parts/sign": {
      "post": {
        "operationId": "signUploadParts",
        "tags": [
          "上传"
        ],
        "summary": "为指定片号签发短时有效的上传地址",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "上传会话 ID。"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/SignPartsRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/SignPartsResponse"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/uploads/{id}/complete": {
      "post": {
        "operationId": "completeUpload",
        "tags": [
          "上传"
        ],
        "summary": "完成上传。先返回 202，再轮询会话状态等待校验结果",
        "description": "服务端复核实际分片的大小、编号、总量与归属后合并对象，随后异步计算 SHA-256 并检查文件结构。重复调用返回当前状态。",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "上传会话 ID。"
          },
          {
            "$ref": "#/components/parameters/IdempotencyKey"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/CompleteUploadRequest"
              }
            }
          }
        },
        "responses": {
          "202": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/UploadSession"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/releases/{id}/files/{fileId}/download": {
      "get": {
        "operationId": "createDownloadGrant",
        "tags": [
          "下载"
        ],
        "summary": "下载授权：短期有效的下载地址、过期时间、大小与摘要",
        "description": "先核对仓库可见性、发布状态与处置状态，再签发短期地址，客户端直接从对象存储传输。下载统计按成功签发的独立下载会话计数；续传带上 session 参数不重复计数。",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          },
          {
            "name": "fileId",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "文件 ID。"
          },
          {
            "name": "session",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "续传或重取失效签名时带上之前的下载会话，不重复计数。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/DownloadGrant"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "410": {
            "description": "已下架或已撤下",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/releases/{id}/files/{fileId}/content": {
      "get": {
        "operationId": "downloadFile",
        "tags": [
          "下载"
        ],
        "summary": "直接下载：跳转到短期有效的下载地址（命令行与脚本用）",
        "description": "核对与计数规则和「下载授权」相同，区别只是以 302 跳转的方式给出地址，便于 curl -L、wget 这类不解析 JSON 的工具使用。断点续传的 Range 请求由对象存储处理；地址过期后重新请求本接口即可。",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          },
          {
            "name": "fileId",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "文件 ID。"
          },
          {
            "name": "session",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "续传或重取失效签名时带上之前的下载会话，不重复计数。"
          }
        ],
        "responses": {
          "302": {
            "description": "跳转",
            "headers": {
              "Location": {
                "schema": {
                  "type": "string"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "410": {
            "description": "已下架或已撤下",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/downloads/{sessionId}/complete": {
      "post": {
        "operationId": "completeDownload",
        "tags": [
          "下载"
        ],
        "summary": "客户端上报下载完成，用于估算完成率",
        "parameters": [
          {
            "name": "sessionId",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "下载会话的 ID。"
          }
        ],
        "responses": {
          "204": {
            "description": "成功，无返回内容",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/reports": {
      "post": {
        "operationId": "createReport",
        "tags": [
          "举报"
        ],
        "summary": "举报仓库或版本；权利人也通过这里提出",
        "parameters": [
          {
            "$ref": "#/components/parameters/IdempotencyKey"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/CreateReportRequest"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ReportReceipt"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "410": {
            "description": "已下架或已撤下",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {},
          {
            "sessionCookie": []
          }
        ]
      }
    },
    "/reports/{id}": {
      "get": {
        "operationId": "getReportStatus",
        "tags": [
          "举报"
        ],
        "summary": "凭提交时得到的凭证查询处理进度",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "举报编号。"
          },
          {
            "name": "code",
            "in": "query",
            "required": true,
            "schema": {
              "type": "string",
              "minLength": 8,
              "maxLength": 128
            },
            "description": "提交举报时得到的查询凭证（trackingCode）。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ReportStatus"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": []
      }
    },
    "/admin/reports": {
      "get": {
        "operationId": "adminListReports",
        "tags": [
          "管理"
        ],
        "summary": "举报队列",
        "parameters": [
          {
            "name": "status",
            "in": "query",
            "required": false,
            "schema": {
              "$ref": "#/components/schemas/ReportStatusValue"
            },
            "description": "只看这个处理状态的。"
          },
          {
            "name": "cursor",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 512
            },
            "description": "上一页返回的 nextCursor，原样传回；不传则从第一页开始。"
          },
          {
            "name": "limit",
            "in": "query",
            "required": false,
            "schema": {
              "default": 20,
              "type": "integer",
              "minimum": 1,
              "maximum": 50
            },
            "description": "每页条数。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/AdminReportPage"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/reports/{id}/decision": {
      "post": {
        "operationId": "adminDecideReport",
        "tags": [
          "管理"
        ],
        "summary": "处理举报：记录理由并执行处置",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "举报编号。"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ReportDecisionRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/AdminReport"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/repos": {
      "get": {
        "operationId": "adminListRepos",
        "tags": [
          "管理"
        ],
        "summary": "按状态查看仓库（含已下架）",
        "parameters": [
          {
            "name": "state",
            "in": "query",
            "required": false,
            "schema": {
              "$ref": "#/components/schemas/RepoState"
            },
            "description": "只看这个状态的。"
          },
          {
            "name": "q",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 200
            },
            "description": "搜索词。"
          },
          {
            "name": "cursor",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 512
            },
            "description": "上一页返回的 nextCursor，原样传回；不传则从第一页开始。"
          },
          {
            "name": "limit",
            "in": "query",
            "required": false,
            "schema": {
              "default": 20,
              "type": "integer",
              "minimum": 1,
              "maximum": 50
            },
            "description": "每页条数。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/RepoPage"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/repos/{id}/takedown": {
      "post": {
        "operationId": "adminTakedownRepo",
        "tags": [
          "管理"
        ],
        "summary": "下架仓库",
        "description": "立即停止新的下载授权并从搜索中移除；已签出的短期链接按期限到期。",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "仓库 ID。"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ModerationRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/RepoDetail"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/repos/{id}/restore": {
      "post": {
        "operationId": "adminRestoreRepo",
        "tags": [
          "管理"
        ],
        "summary": "恢复已下架的仓库",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "仓库 ID。"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ReasonRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/RepoDetail"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/releases/{id}/takedown": {
      "post": {
        "operationId": "adminTakedownRelease",
        "tags": [
          "管理"
        ],
        "summary": "下架某个版本",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ModerationRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ReleaseSummary"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/releases/{id}/restore": {
      "post": {
        "operationId": "adminRestoreRelease",
        "tags": [
          "管理"
        ],
        "summary": "恢复已下架的版本",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "版本 ID。"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ReasonRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ReleaseSummary"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/users": {
      "get": {
        "operationId": "adminListUsers",
        "tags": [
          "管理"
        ],
        "summary": "查找用户",
        "parameters": [
          {
            "name": "q",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 100
            },
            "description": "搜索词。"
          },
          {
            "name": "cursor",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 512
            },
            "description": "上一页返回的 nextCursor，原样传回；不传则从第一页开始。"
          },
          {
            "name": "limit",
            "in": "query",
            "required": false,
            "schema": {
              "default": 20,
              "type": "integer",
              "minimum": 1,
              "maximum": 50
            },
            "description": "每页条数。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/AdminUserPage"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/users/{id}/freeze": {
      "post": {
        "operationId": "adminFreezeUser",
        "tags": [
          "管理"
        ],
        "summary": "冻结发布者：不能再创建、上传和发布",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "用户 ID。"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ReasonRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/AdminUser"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/users/{id}/unfreeze": {
      "post": {
        "operationId": "adminUnfreezeUser",
        "tags": [
          "管理"
        ],
        "summary": "解除冻结",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "用户 ID。"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ReasonRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/AdminUser"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "409": {
            "description": "并发冲突或状态不允许",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/users/{id}/quota": {
      "put": {
        "operationId": "adminUpdateQuota",
        "tags": [
          "管理"
        ],
        "summary": "调整配额",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            },
            "description": "用户 ID。"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/UpdateQuotaRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/AdminUser"
                }
              }
            }
          },
          "400": {
            "description": "请求格式错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "404": {
            "description": "不存在或不可见",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/audit": {
      "get": {
        "operationId": "adminListAudit",
        "tags": [
          "管理"
        ],
        "summary": "审计记录",
        "parameters": [
          {
            "name": "objectType",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 40
            },
            "description": "只看这类对象的记录。"
          },
          {
            "name": "objectId",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 80
            },
            "description": "只看这个对象的记录。"
          },
          {
            "name": "action",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "maxLength": 80
            },
            "description": "只看这个动作的记录。"
          },
          {
            "name": "cursor",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "minLength": 1,
              "maxLength": 512
            },
            "description": "上一页返回的 nextCursor，原样传回；不传则从第一页开始。"
          },
          {
            "name": "limit",
            "in": "query",
            "required": false,
            "schema": {
              "default": 20,
              "type": "integer",
              "minimum": 1,
              "maximum": 50
            },
            "description": "每页条数。"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/AuditPage"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "422": {
            "description": "内容无效",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    },
    "/admin/stats": {
      "get": {
        "operationId": "adminGetStats",
        "tags": [
          "管理"
        ],
        "summary": "运行指标：队列、等待校验时长、待回收字节与费用估算",
        "responses": {
          "200": {
            "description": "成功",
            "headers": {
              "X-Request-Id": {
                "$ref": "#/components/headers/RequestId"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/OpsStats"
                }
              }
            }
          },
          "401": {
            "description": "需要登录",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "403": {
            "description": "无权执行",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "429": {
            "description": "被限流；Retry-After 给出建议的重试等待时间",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "500": {
            "description": "服务内部错误",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          },
          "503": {
            "description": "服务暂不可用",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        },
        "security": [
          {
            "sessionCookie": []
          }
        ],
        "x-required-role": "admin"
      }
    }
  },
  "components": {
    "schemas": {
      "AccountState": {
        "type": "string",
        "enum": [
          "active",
          "frozen"
        ],
        "description": "账号状态：active 正常；frozen 已被冻结，不能创建、上传和发布。"
      },
      "AdminReport": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "举报编号。"
          },
          "status": {
            "description": "处理状态。",
            "$ref": "#/components/schemas/ReportStatusValue"
          },
          "category": {
            "description": "类别。",
            "$ref": "#/components/schemas/ReportCategory"
          },
          "details": {
            "type": "string",
            "description": "举报人填写的具体情况。"
          },
          "targetType": {
            "type": "string",
            "enum": [
              "repo",
              "release"
            ],
            "description": "举报的对象：repo 整个仓库；release 某个版本。"
          },
          "target": {
            "type": "object",
            "properties": {
              "repoId": {
                "type": "string",
                "format": "uuid",
                "description": "仓库 ID。"
              },
              "releaseId": {
                "anyOf": [
                  {
                    "type": "string",
                    "format": "uuid"
                  },
                  {
                    "type": "null"
                  }
                ],
                "description": "版本 ID；举报的是整个仓库时为 null。"
              },
              "owner": {
                "type": "string",
                "description": "发布者用户名。"
              },
              "ownerId": {
                "type": "string",
                "format": "uuid",
                "description": "发布者的用户 ID。"
              },
              "name": {
                "type": "string",
                "description": "仓库名。"
              },
              "slug": {
                "type": "string",
                "description": "仓库的规范名。"
              },
              "version": {
                "description": "版本号；举报的是整个仓库时为 null。",
                "type": [
                  "string",
                  "null"
                ]
              },
              "repoState": {
                "description": "仓库现在的状态。",
                "$ref": "#/components/schemas/RepoState"
              },
              "releaseState": {
                "anyOf": [
                  {
                    "$ref": "#/components/schemas/ReleaseState"
                  },
                  {
                    "type": "null"
                  }
                ],
                "description": "版本现在的状态；举报的是整个仓库时为 null。"
              }
            },
            "required": [
              "repoId",
              "releaseId",
              "owner",
              "ownerId",
              "name",
              "slug",
              "version",
              "repoState",
              "releaseState"
            ],
            "additionalProperties": false,
            "description": "被举报的内容。"
          },
          "reporter": {
            "type": "object",
            "properties": {
              "userId": {
                "anyOf": [
                  {
                    "type": "string",
                    "format": "uuid"
                  },
                  {
                    "type": "null"
                  }
                ],
                "description": "举报人的用户 ID；未登录提交时为 null。"
              },
              "handle": {
                "description": "举报人的用户名；未登录提交时为 null。",
                "type": [
                  "string",
                  "null"
                ]
              },
              "contactEmail": {
                "description": "举报人留下的联系邮箱；没有留时为 null。",
                "type": [
                  "string",
                  "null"
                ]
              },
              "rightsHolder": {
                "type": "boolean",
                "description": "是否以权利人或其代理人的身份提出。"
              }
            },
            "required": [
              "userId",
              "handle",
              "contactEmail",
              "rightsHolder"
            ],
            "additionalProperties": false,
            "description": "举报人。"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "提交时间。"
          },
          "decision": {
            "anyOf": [
              {
                "type": "object",
                "properties": {
                  "action": {
                    "description": "处置动作。",
                    "$ref": "#/components/schemas/ReportAction"
                  },
                  "reason": {
                    "type": "string",
                    "description": "处置理由。"
                  },
                  "decidedBy": {
                    "description": "处理人的用户名。",
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "decidedAt": {
                    "type": "string",
                    "format": "date-time",
                    "description": "处理时间。"
                  }
                },
                "required": [
                  "action",
                  "reason",
                  "decidedBy",
                  "decidedAt"
                ],
                "additionalProperties": false
              },
              {
                "type": "null"
              }
            ],
            "description": "处理结果；尚未处理时为 null。"
          }
        },
        "required": [
          "id",
          "status",
          "category",
          "details",
          "targetType",
          "target",
          "reporter",
          "createdAt",
          "decision"
        ],
        "additionalProperties": false,
        "description": "举报队列里的一项"
      },
      "AdminReportPage": {
        "type": "object",
        "properties": {
          "items": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/AdminReport"
            },
            "description": "这一页的内容。"
          },
          "nextCursor": {
            "description": "下一页的游标；没有更多时为 null。",
            "type": [
              "string",
              "null"
            ]
          }
        },
        "required": [
          "items",
          "nextCursor"
        ],
        "additionalProperties": false,
        "description": "一页举报"
      },
      "AdminUser": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "用户 ID。"
          },
          "handle": {
            "type": "string",
            "description": "用户名。"
          },
          "displayName": {
            "type": "string",
            "description": "显示名称。"
          },
          "role": {
            "description": "角色。",
            "$ref": "#/components/schemas/UserRole"
          },
          "accountState": {
            "type": "string",
            "enum": [
              "active",
              "frozen",
              "deleted"
            ],
            "description": "账号状态：active 正常；frozen 已冻结；deleted 已删除。"
          },
          "frozenReason": {
            "description": "冻结理由；未冻结为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "注册时间。"
          },
          "repoCount": {
            "type": "integer",
            "minimum": 0,
            "description": "名下的仓库数。"
          },
          "quota": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/Quota"
              },
              {
                "type": "null"
              }
            ],
            "description": "配额与用量；没有配额记录时为 null。"
          }
        },
        "required": [
          "id",
          "handle",
          "displayName",
          "role",
          "accountState",
          "frozenReason",
          "createdAt",
          "repoCount",
          "quota"
        ],
        "additionalProperties": false,
        "description": "管理页里的一个用户"
      },
      "AdminUserPage": {
        "type": "object",
        "properties": {
          "items": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/AdminUser"
            },
            "description": "这一页的内容。"
          },
          "nextCursor": {
            "description": "下一页的游标；没有更多时为 null。",
            "type": [
              "string",
              "null"
            ]
          }
        },
        "required": [
          "items",
          "nextCursor"
        ],
        "additionalProperties": false,
        "description": "一页用户"
      },
      "AuditEvent": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "description": "记录编号。"
          },
          "actor": {
            "type": "object",
            "properties": {
              "id": {
                "anyOf": [
                  {
                    "type": "string",
                    "format": "uuid"
                  },
                  {
                    "type": "null"
                  }
                ],
                "description": "操作者的用户 ID；后台任务为 null。"
              },
              "handle": {
                "description": "操作者的用户名；后台任务为 null。",
                "type": [
                  "string",
                  "null"
                ]
              },
              "kind": {
                "type": "string",
                "enum": [
                  "user",
                  "admin",
                  "system"
                ],
                "description": "操作者的类别：user 用户本人；admin 管理员；system 后台任务。"
              }
            },
            "required": [
              "id",
              "handle",
              "kind"
            ],
            "additionalProperties": false,
            "description": "操作者。"
          },
          "action": {
            "type": "string",
            "description": "动作，例如 user.signup。"
          },
          "objectType": {
            "type": "string",
            "description": "对象的类别。"
          },
          "objectId": {
            "type": "string",
            "description": "对象的 ID。"
          },
          "reason": {
            "description": "理由；没有填写时为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "metadata": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {},
            "description": "与这次操作有关的补充数据。"
          },
          "requestId": {
            "description": "触发这次操作的请求编号；没有时为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "发生时间。"
          }
        },
        "required": [
          "id",
          "actor",
          "action",
          "objectType",
          "objectId",
          "reason",
          "metadata",
          "requestId",
          "createdAt"
        ],
        "additionalProperties": false,
        "description": "审计记录：操作者、对象、理由与时间"
      },
      "AuditPage": {
        "type": "object",
        "properties": {
          "items": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/AuditEvent"
            },
            "description": "这一页的内容。"
          },
          "nextCursor": {
            "description": "下一页的游标；没有更多时为 null。",
            "type": [
              "string",
              "null"
            ]
          }
        },
        "required": [
          "items",
          "nextCursor"
        ],
        "additionalProperties": false,
        "description": "一页审计记录"
      },
      "CardDevice": {
        "type": "object",
        "properties": {
          "device": {
            "type": "string",
            "minLength": 1,
            "maxLength": 120,
            "description": "设备型号，例如 MacBook Air M2 16 GB。"
          },
          "runtime": {
            "type": "string",
            "maxLength": 120,
            "description": "运行时与版本，例如 llama.cpp b4000。"
          },
          "performance": {
            "type": "string",
            "maxLength": 160,
            "description": "实测速度，例如 42 tokens/s。"
          },
          "memory": {
            "type": "string",
            "maxLength": 80,
            "description": "内存或显存占用，例如 1.8 GiB。"
          },
          "notes": {
            "type": "string",
            "maxLength": 300,
            "description": "补充说明。"
          }
        },
        "required": [
          "device",
          "runtime",
          "performance",
          "memory",
          "notes"
        ],
        "additionalProperties": false,
        "description": "实测设备"
      },
      "CardExample": {
        "type": "object",
        "properties": {
          "input": {
            "type": "string",
            "maxLength": 4000,
            "description": "输入。"
          },
          "output": {
            "type": "string",
            "maxLength": 4000,
            "description": "模型的输出。"
          },
          "note": {
            "type": "string",
            "maxLength": 500,
            "description": "补充说明。"
          }
        },
        "required": [
          "input",
          "output",
          "note"
        ],
        "additionalProperties": false,
        "description": "输入输出样例"
      },
      "CardProvenance": {
        "type": "object",
        "properties": {
          "weightsSource": {
            "type": "string",
            "maxLength": 1000,
            "description": "权重来源：自行训练、从哪个上游转换或量化而来。"
          },
          "baseModel": {
            "type": "string",
            "maxLength": 300,
            "description": "基础模型；从头训练的写明「无」。"
          },
          "redistribution": {
            "type": "string",
            "maxLength": 1000,
            "description": "再分发许可：依据什么有权在这里公开分发这些权重。"
          },
          "redistributionConfirmed": {
            "type": "boolean",
            "description": "发布者确认上述声明属实。发布时必须为 true。"
          }
        },
        "required": [
          "weightsSource",
          "baseModel",
          "redistribution",
          "redistributionConfirmed"
        ],
        "additionalProperties": false,
        "description": "来源声明"
      },
      "CompleteUploadRequest": {
        "type": "object",
        "properties": {
          "sha256": {
            "type": "string",
            "pattern": "^[0-9a-f]{64}$",
            "description": "客户端对整个文件计算的 SHA-256；服务端独立重算并比对。"
          },
          "parts": {
            "description": "可选：客户端记录的分片 ETag，服务端与存储侧核对。",
            "maxItems": 10000,
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "partNumber": {
                  "type": "integer",
                  "minimum": 1,
                  "description": "片号。"
                },
                "etag": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 200,
                  "description": "上传这一片时对象存储返回的 ETag。"
                }
              },
              "required": [
                "partNumber",
                "etag"
              ],
              "additionalProperties": false
            }
          },
          "partStats": {
            "description": "可选：这次上传里，客户端向对象存储传分片的次数和其中失败的次数（断网和用户暂停不算）。只用于统计分片失败率，不影响上传结果。",
            "type": "object",
            "properties": {
              "attempts": {
                "type": "integer",
                "minimum": 0,
                "maximum": 10000000,
                "description": "向对象存储传分片的总次数。"
              },
              "failures": {
                "type": "integer",
                "minimum": 0,
                "maximum": 10000000,
                "description": "其中失败的次数。"
              }
            },
            "required": [
              "attempts",
              "failures"
            ],
            "additionalProperties": false
          }
        },
        "required": [
          "sha256"
        ],
        "additionalProperties": false,
        "description": "完成上传"
      },
      "CreateReleaseRequest": {
        "type": "object",
        "properties": {
          "version": {
            "description": "版本号，例如 v1.0.0；可以稍后再填。",
            "type": "string",
            "minLength": 1,
            "maxLength": 64
          },
          "license": {
            "description": "许可证；可以稍后再选。",
            "$ref": "#/components/schemas/LicenseId"
          },
          "copyFromLatest": {
            "description": "沿用上一个已发布版本的文件（引用同一份已校验内容，不重复占用配额）。",
            "type": "boolean"
          }
        },
        "additionalProperties": false,
        "description": "新建草稿"
      },
      "CreateRepoRequest": {
        "type": "object",
        "properties": {
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 100,
            "description": "仓库名：字母、数字、点、下划线和连字符，首尾必须是字母或数字。同一用户名下不区分大小写判重。"
          },
          "summary": {
            "type": "string",
            "maxLength": 200,
            "description": "一句话用途。"
          },
          "task": {
            "description": "任务标签。",
            "$ref": "#/components/schemas/TaskId"
          }
        },
        "required": [
          "name",
          "summary",
          "task"
        ],
        "additionalProperties": false,
        "description": "创建仓库"
      },
      "CreateReportRequest": {
        "type": "object",
        "properties": {
          "targetType": {
            "type": "string",
            "enum": [
              "repo",
              "release"
            ],
            "description": "举报的对象：repo 整个仓库；release 某个版本。"
          },
          "targetId": {
            "type": "string",
            "format": "uuid",
            "description": "对象的 ID。"
          },
          "category": {
            "description": "类别。",
            "$ref": "#/components/schemas/ReportCategory"
          },
          "details": {
            "type": "string",
            "minLength": 10,
            "maxLength": 5000,
            "description": "具体情况。"
          },
          "contactEmail": {
            "description": "未登录时必填，用于回复处理结果。",
            "type": "string",
            "maxLength": 254,
            "format": "email"
          },
          "rightsHolder": {
            "description": "是否以权利人或其代理人的身份提出。",
            "type": "boolean"
          }
        },
        "required": [
          "targetType",
          "targetId",
          "category",
          "details"
        ],
        "additionalProperties": false,
        "description": "提交举报"
      },
      "CreateUploadRequest": {
        "type": "object",
        "properties": {
          "path": {
            "type": "string",
            "minLength": 1,
            "maxLength": 1024,
            "description": "文件在仓库内的路径，例如 model.Q4_K_M.gguf 或 tokenizer/config.json。"
          },
          "sizeBytes": {
            "type": "integer",
            "minimum": 1,
            "description": "文件大小（字节）。"
          },
          "sha256": {
            "description": "已知摘要时提供：仓库内已有相同内容则直接复用，不必重传。",
            "type": "string",
            "pattern": "^[0-9a-f]{64}$"
          }
        },
        "required": [
          "path",
          "sizeBytes"
        ],
        "additionalProperties": false,
        "description": "声明要上传的一个文件"
      },
      "CreateUploadResponse": {
        "type": "object",
        "properties": {
          "reused": {
            "type": "boolean",
            "description": "true 表示复用了仓库内已校验的相同内容，没有创建上传会话。"
          },
          "upload": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/UploadSession"
              },
              {
                "type": "null"
              }
            ],
            "description": "上传会话；复用已有内容时为 null。"
          },
          "file": {
            "description": "草稿里的文件记录。",
            "$ref": "#/components/schemas/ReleaseFile"
          }
        },
        "required": [
          "reused",
          "upload",
          "file"
        ],
        "additionalProperties": false,
        "description": "上传会话，或者复用已有内容的结果"
      },
      "DeleteAccountRequest": {
        "type": "object",
        "properties": {
          "confirmHandle": {
            "type": "string",
            "minLength": 1,
            "maxLength": 39,
            "description": "本人的用户名，用于确认。"
          }
        },
        "required": [
          "confirmHandle"
        ],
        "additionalProperties": false,
        "description": "填写自己的用户名以确认删除账号"
      },
      "DownloadGrant": {
        "type": "object",
        "properties": {
          "url": {
            "type": "string",
            "description": "短期有效的下载地址，直接指向对象存储。不要长期保存或分享。"
          },
          "expiresAt": {
            "type": "string",
            "format": "date-time",
            "description": "地址的过期时间。"
          },
          "sizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "文件大小（字节）。"
          },
          "sha256": {
            "type": "string",
            "pattern": "^[0-9a-f]{64}$",
            "description": "文件内容的 SHA-256（小写十六进制）；下载后用它核对。"
          },
          "path": {
            "type": "string",
            "description": "文件在仓库内的路径。"
          },
          "fileName": {
            "type": "string",
            "description": "建议保存的文件名。"
          },
          "sessionId": {
            "type": "string",
            "format": "uuid",
            "description": "下载会话。续传时带回同一个会话，不会被重复计数。"
          }
        },
        "required": [
          "url",
          "expiresAt",
          "sizeBytes",
          "sha256",
          "path",
          "fileName",
          "sessionId"
        ],
        "additionalProperties": false,
        "description": "下载授权"
      },
      "Error": {
        "type": "object",
        "properties": {
          "error": {
            "type": "object",
            "properties": {
              "code": {
                "type": "string",
                "description": "稳定的机器可读错误码，例如 not_found、rate_limited。程序按它分支，不要解析 message。"
              },
              "message": {
                "type": "string",
                "description": "给人看的说明。"
              },
              "requestId": {
                "type": "string",
                "description": "本次请求的编号，与响应头 X-Request-Id 相同；反馈问题时请带上。"
              },
              "details": {
                "description": "与这个错误有关的补充数据，内容随错误码而不同。",
                "type": "object",
                "propertyNames": {
                  "type": "string"
                },
                "additionalProperties": {}
              },
              "issues": {
                "description": "请求内容无效时逐项列出问题。",
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "path": {
                      "type": "string",
                      "description": "出问题的字段。"
                    },
                    "code": {
                      "type": "string",
                      "description": "问题的类别。"
                    },
                    "message": {
                      "type": "string",
                      "description": "给人看的说明。"
                    }
                  },
                  "required": [
                    "path",
                    "code",
                    "message"
                  ],
                  "additionalProperties": false
                }
              },
              "retryAfterSeconds": {
                "description": "被限流或服务暂不可用时建议的重试等待秒数，与响应头 Retry-After 相同。",
                "type": "integer"
              }
            },
            "required": [
              "code",
              "message",
              "requestId"
            ],
            "additionalProperties": false,
            "description": "错误信息。"
          }
        },
        "required": [
          "error"
        ],
        "additionalProperties": false,
        "description": "统一错误结构：所有 4xx 和 5xx 响应的响应体都是它。"
      },
      "FileFailure": {
        "type": "object",
        "properties": {
          "code": {
            "type": "string",
            "description": "原因的机器可读代码。"
          },
          "message": {
            "type": "string",
            "description": "给人看的说明。"
          }
        },
        "required": [
          "code",
          "message"
        ],
        "additionalProperties": false,
        "description": "文件没有通过校验的原因"
      },
      "FileFormat": {
        "type": "string",
        "enum": [
          "gguf",
          "safetensors",
          "onnx",
          "tflite",
          "onnx-data",
          "json",
          "text"
        ],
        "description": "文件格式"
      },
      "FileState": {
        "type": "string",
        "enum": [
          "uploading",
          "verifying",
          "ready",
          "failed",
          "quarantined"
        ],
        "description": "文件检查状态：uploading 上传中；verifying 已传完，等待服务端校验；ready 校验通过；failed 内容破损或与声明不符；quarantined 内容可疑，已被隔离。"
      },
      "LicenseId": {
        "type": "string",
        "enum": [
          "apache-2.0",
          "mit",
          "bsd-3-clause",
          "bsd-2-clause",
          "mpl-2.0",
          "lgpl-3.0",
          "gpl-3.0",
          "agpl-3.0",
          "cc0-1.0",
          "cc-by-4.0",
          "cc-by-sa-4.0",
          "cc-by-nc-4.0",
          "cc-by-nc-sa-4.0",
          "unlicense",
          "other"
        ],
        "description": "许可证标识"
      },
      "Manifest": {
        "type": "object",
        "properties": {
          "schemaVersion": {
            "type": "number",
            "const": 1,
            "description": "清单格式的版本。"
          },
          "releaseId": {
            "type": "string",
            "format": "uuid",
            "description": "版本 ID。"
          },
          "owner": {
            "type": "string",
            "description": "发布者用户名。"
          },
          "repo": {
            "type": "string",
            "description": "仓库的规范名。"
          },
          "version": {
            "type": "string",
            "description": "版本号。"
          },
          "license": {
            "description": "许可证。",
            "$ref": "#/components/schemas/LicenseId"
          },
          "licenseName": {
            "description": "许可证的名称；没有时为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "licenseUrl": {
            "description": "许可证全文的链接；没有时为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "card": {
            "description": "发布时的模型卡。",
            "$ref": "#/components/schemas/ManifestCard"
          },
          "files": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/ManifestFile"
            },
            "description": "全部文件，按路径排序。"
          },
          "totalSizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "全部文件的总大小（字节）。"
          },
          "publishedAt": {
            "type": "string",
            "format": "date-time",
            "description": "发布时间。"
          }
        },
        "required": [
          "schemaVersion",
          "releaseId",
          "owner",
          "repo",
          "version",
          "license",
          "licenseName",
          "licenseUrl",
          "card",
          "files",
          "totalSizeBytes",
          "publishedAt"
        ],
        "additionalProperties": false,
        "description": "发布后不再变化的版本清单"
      },
      "ManifestCard": {
        "type": "object",
        "properties": {
          "summary": {
            "type": "string",
            "description": "发布时仓库的一句话用途。"
          },
          "task": {
            "description": "发布时仓库的任务标签。",
            "$ref": "#/components/schemas/TaskId"
          },
          "description": {
            "type": "string",
            "description": "说明正文，Markdown。"
          },
          "examples": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/CardExample"
            },
            "description": "输入输出样例。"
          },
          "provenance": {
            "description": "来源声明。",
            "$ref": "#/components/schemas/CardProvenance"
          },
          "intendedUse": {
            "type": "string",
            "description": "适用范围，Markdown。"
          },
          "limitations": {
            "type": "string",
            "description": "失败案例与已知局限，Markdown。"
          },
          "devices": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/CardDevice"
            },
            "description": "实测设备。"
          }
        },
        "required": [
          "summary",
          "task",
          "description",
          "examples",
          "provenance",
          "intendedUse",
          "limitations",
          "devices"
        ],
        "additionalProperties": false,
        "description": "发布时的模型卡快照"
      },
      "ManifestFile": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "文件 ID；下载时用它。"
          },
          "path": {
            "type": "string",
            "description": "仓库内的规范路径。"
          },
          "sizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "文件大小（字节）。"
          },
          "sha256": {
            "type": "string",
            "pattern": "^[0-9a-f]{64}$",
            "description": "文件内容的 SHA-256（小写十六进制）；下载后用它核对。"
          },
          "format": {
            "description": "文件格式。",
            "$ref": "#/components/schemas/FileFormat"
          }
        },
        "required": [
          "id",
          "path",
          "sizeBytes",
          "sha256",
          "format"
        ],
        "additionalProperties": false,
        "description": "清单里的一个文件"
      },
      "Me": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "用户 ID。"
          },
          "handle": {
            "type": "string",
            "description": "用户名；选定后不能修改。"
          },
          "displayName": {
            "type": "string",
            "description": "显示名称。"
          },
          "bio": {
            "type": "string",
            "description": "个人简介。"
          },
          "role": {
            "description": "角色。",
            "$ref": "#/components/schemas/UserRole"
          },
          "accountState": {
            "description": "账号状态。",
            "$ref": "#/components/schemas/AccountState"
          },
          "frozenReason": {
            "description": "账号被冻结时的说明；未冻结为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "注册时间。"
          },
          "quota": {
            "description": "配额与用量。",
            "$ref": "#/components/schemas/Quota"
          }
        },
        "required": [
          "id",
          "handle",
          "displayName",
          "bio",
          "role",
          "accountState",
          "frozenReason",
          "createdAt",
          "quota"
        ],
        "additionalProperties": false,
        "description": "本人资料"
      },
      "Meta": {
        "type": "object",
        "properties": {
          "apiVersion": {
            "type": "string",
            "const": "v1",
            "description": "接口版本。"
          },
          "environment": {
            "type": "string",
            "enum": [
              "local",
              "test",
              "staging",
              "production"
            ],
            "description": "运行环境。"
          },
          "features": {
            "type": "object",
            "properties": {
              "registrationOpen": {
                "type": "boolean",
                "description": "是否开放新用户注册。"
              },
              "storageConfigured": {
                "type": "boolean",
                "description": "对象存储是否已接入；未接入时不能上传和下载。"
              },
              "uploadsPaused": {
                "type": "boolean",
                "description": "是否暂停了新上传（存储预算达到上限时）；已发布内容的浏览和下载不受影响。"
              },
              "authProviders": {
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "id": {
                      "type": "string",
                      "description": "登录方的标识，用在登录接口的路径里。"
                    },
                    "name": {
                      "type": "string",
                      "description": "显示名称。"
                    }
                  },
                  "required": [
                    "id",
                    "name"
                  ],
                  "additionalProperties": false
                },
                "description": "可用的登录方式。"
              }
            },
            "required": [
              "registrationOpen",
              "storageConfigured",
              "uploadsPaused",
              "authProviders"
            ],
            "additionalProperties": false,
            "description": "已开放的功能。"
          },
          "limits": {
            "type": "object",
            "properties": {
              "maxFileBytes": {
                "type": "integer",
                "minimum": 0,
                "description": "单个文件的上限（字节）。"
              },
              "maxReleaseBytes": {
                "type": "integer",
                "minimum": 0,
                "description": "单个版本的上限（字节）。"
              },
              "accountBytes": {
                "type": "integer",
                "minimum": 0,
                "description": "每个账号默认的存储上限（字节）。"
              },
              "maxAuxFileBytes": {
                "type": "integer",
                "minimum": 0,
                "description": "JSON 与文本配套文件的单文件上限（字节）。"
              },
              "maxConcurrentUploads": {
                "type": "integer",
                "description": "每个账号同时进行的上传任务数。"
              },
              "maxFilesPerRelease": {
                "type": "integer",
                "description": "单个版本的文件数上限。"
              },
              "partSizeBytes": {
                "type": "integer",
                "minimum": 0,
                "description": "分片上传的固定分片大小（字节）；末片可以更小。"
              },
              "uploadSessionTtlSeconds": {
                "type": "integer",
                "description": "上传会话的有效期（秒）。"
              },
              "partUrlTtlSeconds": {
                "type": "integer",
                "description": "分片上传地址的有效期（秒）。"
              },
              "downloadUrlTtlSeconds": {
                "type": "integer",
                "description": "下载地址的有效期（秒）。"
              }
            },
            "required": [
              "maxFileBytes",
              "maxReleaseBytes",
              "accountBytes",
              "maxAuxFileBytes",
              "maxConcurrentUploads",
              "maxFilesPerRelease",
              "partSizeBytes",
              "uploadSessionTtlSeconds",
              "partUrlTtlSeconds",
              "downloadUrlTtlSeconds"
            ],
            "additionalProperties": false,
            "description": "当前的限额与有效期。"
          },
          "termsVersion": {
            "type": "string",
            "description": "当前的服务条款版本。"
          }
        },
        "required": [
          "apiVersion",
          "environment",
          "features",
          "limits",
          "termsVersion"
        ],
        "additionalProperties": false,
        "description": "公开的运行配置"
      },
      "ModelCard": {
        "type": "object",
        "properties": {
          "description": {
            "type": "string",
            "maxLength": 50000,
            "description": "说明正文，Markdown。按不可信内容渲染，原始 HTML 不生效。"
          },
          "examples": {
            "maxItems": 10,
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/CardExample"
            },
            "description": "输入输出样例。"
          },
          "provenance": {
            "description": "来源声明。",
            "$ref": "#/components/schemas/CardProvenance"
          },
          "intendedUse": {
            "type": "string",
            "maxLength": 10000,
            "description": "适用范围，Markdown。"
          },
          "limitations": {
            "type": "string",
            "maxLength": 10000,
            "description": "失败案例与已知局限，Markdown。"
          },
          "devices": {
            "maxItems": 20,
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/CardDevice"
            },
            "description": "实测设备。"
          }
        },
        "required": [
          "description",
          "examples",
          "provenance",
          "intendedUse",
          "limitations",
          "devices"
        ],
        "additionalProperties": false,
        "description": "模型卡"
      },
      "ModerationRequest": {
        "type": "object",
        "properties": {
          "reason": {
            "type": "string",
            "minLength": 3,
            "maxLength": 2000,
            "description": "下架理由，记入审计记录。"
          },
          "purge": {
            "description": "加急处置：跳过回收期，立即清除对象。清除后不能恢复。",
            "type": "boolean"
          }
        },
        "required": [
          "reason"
        ],
        "additionalProperties": false,
        "description": "下架"
      },
      "ModerationState": {
        "type": "string",
        "enum": [
          "pending",
          "approved",
          "quarantined"
        ],
        "description": "内容审核状态：pending 还没有检查完；approved 检查通过；quarantined 已被隔离。"
      },
      "OpsStats": {
        "type": "object",
        "properties": {
          "generatedAt": {
            "type": "string",
            "format": "date-time",
            "description": "这份统计生成的时间。"
          },
          "users": {
            "type": "object",
            "properties": {
              "total": {
                "type": "integer",
                "minimum": 0,
                "description": "用户总数。"
              },
              "frozen": {
                "type": "integer",
                "minimum": 0,
                "description": "其中被冻结的。"
              }
            },
            "required": [
              "total",
              "frozen"
            ],
            "additionalProperties": false,
            "description": "用户。"
          },
          "repos": {
            "type": "object",
            "properties": {
              "total": {
                "type": "integer",
                "minimum": 0,
                "description": "仓库总数。"
              },
              "published": {
                "type": "integer",
                "minimum": 0,
                "description": "已有公开版本的。"
              },
              "takenDown": {
                "type": "integer",
                "minimum": 0,
                "description": "已被下架的。"
              }
            },
            "required": [
              "total",
              "published",
              "takenDown"
            ],
            "additionalProperties": false,
            "description": "仓库。"
          },
          "storage": {
            "type": "object",
            "properties": {
              "liveBytes": {
                "type": "integer",
                "minimum": 0,
                "description": "已校验且仍被引用的字节数。"
              },
              "reservedBytes": {
                "type": "integer",
                "minimum": 0,
                "description": "进行中的上传预留的字节数。"
              },
              "pendingGcBytes": {
                "type": "integer",
                "minimum": 0,
                "description": "引用归零、等待回收的字节数。"
              },
              "hardCapBytes": {
                "anyOf": [
                  {
                    "type": "integer",
                    "minimum": 0
                  },
                  {
                    "type": "null"
                  }
                ],
                "description": "存储的硬上限（字节）；没有设置时为 null。"
              },
              "uploadsPaused": {
                "type": "boolean",
                "description": "是否已暂停新上传。"
              },
              "backup": {
                "type": "object",
                "properties": {
                  "lastRunAt": {
                    "anyOf": [
                      {
                        "type": "string",
                        "format": "date-time"
                      },
                      {
                        "type": "null"
                      }
                    ],
                    "description": "最近一轮备份结束的时间；从来没有运行过时为 null。"
                  },
                  "pendingObjects": {
                    "type": "integer",
                    "minimum": 0,
                    "description": "应当有备份、还没有的内容的个数。"
                  },
                  "pendingBytes": {
                    "type": "integer",
                    "minimum": 0,
                    "description": "这些内容的字节数。"
                  },
                  "oldestPendingSeconds": {
                    "anyOf": [
                      {
                        "type": "integer"
                      },
                      {
                        "type": "null"
                      }
                    ],
                    "description": "其中等得最久的一份已经等了多少秒；没有时为 null。"
                  }
                },
                "required": [
                  "lastRunAt",
                  "pendingObjects",
                  "pendingBytes",
                  "oldestPendingSeconds"
                ],
                "additionalProperties": false,
                "description": "对象备份（另一个桶、另一套凭证）的进度。"
              }
            },
            "required": [
              "liveBytes",
              "reservedBytes",
              "pendingGcBytes",
              "hardCapBytes",
              "uploadsPaused",
              "backup"
            ],
            "additionalProperties": false,
            "description": "存储。"
          },
          "uploads": {
            "type": "object",
            "properties": {
              "active": {
                "type": "integer",
                "minimum": 0,
                "description": "进行中的上传数。"
              },
              "verifying": {
                "type": "integer",
                "minimum": 0,
                "description": "等待校验的上传数。"
              },
              "oldestVerifyingSeconds": {
                "anyOf": [
                  {
                    "type": "integer"
                  },
                  {
                    "type": "null"
                  }
                ],
                "description": "等待校验最久的一个已经等了多少秒；没有时为 null。"
              },
              "failedLast24h": {
                "type": "integer",
                "minimum": 0,
                "description": "近 24 小时没有通过校验的上传数。"
              },
              "partAttemptsLast24h": {
                "type": "integer",
                "minimum": 0,
                "description": "近 24 小时浏览器上报的分片上传次数（上传完成时上报）。"
              },
              "partFailuresLast24h": {
                "type": "integer",
                "minimum": 0,
                "description": "其中失败的次数。"
              },
              "partFailureRate": {
                "anyOf": [
                  {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 1
                  },
                  {
                    "type": "null"
                  }
                ],
                "description": "分片失败率，0 到 1；近 24 小时没有上报时为 null。"
              }
            },
            "required": [
              "active",
              "verifying",
              "oldestVerifyingSeconds",
              "failedLast24h",
              "partAttemptsLast24h",
              "partFailuresLast24h",
              "partFailureRate"
            ],
            "additionalProperties": false,
            "description": "上传。"
          },
          "api": {
            "type": "object",
            "properties": {
              "recent": {
                "type": "object",
                "properties": {
                  "windowMinutes": {
                    "type": "integer",
                    "description": "窗口的长度（分钟）。"
                  },
                  "requests": {
                    "type": "integer",
                    "minimum": 0,
                    "description": "请求数。"
                  },
                  "serverErrors": {
                    "type": "integer",
                    "minimum": 0,
                    "description": "服务端出错（5xx）的次数；功能被主动停用或尚未接入时的 503 不算。"
                  },
                  "errorRate": {
                    "anyOf": [
                      {
                        "type": "number",
                        "minimum": 0,
                        "maximum": 1
                      },
                      {
                        "type": "null"
                      }
                    ],
                    "description": "错误率，0 到 1；窗口内没有请求时为 null。"
                  }
                },
                "required": [
                  "windowMinutes",
                  "requests",
                  "serverErrors",
                  "errorRate"
                ],
                "additionalProperties": false,
                "description": "近一段时间：巡检按这个窗口判断要不要告警。"
              },
              "last24h": {
                "type": "object",
                "properties": {
                  "requests": {
                    "type": "integer",
                    "minimum": 0,
                    "description": "请求数。"
                  },
                  "serverErrors": {
                    "type": "integer",
                    "minimum": 0,
                    "description": "服务端出错（5xx）的次数。"
                  },
                  "errorRate": {
                    "anyOf": [
                      {
                        "type": "number",
                        "minimum": 0,
                        "maximum": 1
                      },
                      {
                        "type": "null"
                      }
                    ],
                    "description": "错误率，0 到 1；没有请求时为 null。"
                  }
                },
                "required": [
                  "requests",
                  "serverErrors",
                  "errorRate"
                ],
                "additionalProperties": false,
                "description": "近 24 小时。"
              }
            },
            "required": [
              "recent",
              "last24h"
            ],
            "additionalProperties": false,
            "description": "接口请求。"
          },
          "jobs": {
            "type": "object",
            "properties": {
              "queued": {
                "type": "integer",
                "minimum": 0,
                "description": "排队中的任务数。"
              },
              "running": {
                "type": "integer",
                "minimum": 0,
                "description": "执行中的任务数。"
              },
              "dead": {
                "type": "integer",
                "minimum": 0,
                "description": "多次失败后不再重试的任务数。"
              },
              "oldestQueuedSeconds": {
                "anyOf": [
                  {
                    "type": "integer"
                  },
                  {
                    "type": "null"
                  }
                ],
                "description": "排队最久的任务已经等了多少秒；没有排队的任务时为 null。"
              }
            },
            "required": [
              "queued",
              "running",
              "dead",
              "oldestQueuedSeconds"
            ],
            "additionalProperties": false,
            "description": "后台任务。"
          },
          "reports": {
            "type": "object",
            "properties": {
              "open": {
                "type": "integer",
                "minimum": 0,
                "description": "待处理的举报数。"
              }
            },
            "required": [
              "open"
            ],
            "additionalProperties": false,
            "description": "举报。"
          },
          "cost": {
            "type": "object",
            "properties": {
              "month": {
                "type": "string",
                "description": "统计月份，UTC，例如 2026-12。"
              },
              "classAOperations": {
                "type": "integer",
                "minimum": 0,
                "description": "对象存储的 A 类操作（写入、列出）次数。"
              },
              "classBOperations": {
                "type": "integer",
                "minimum": 0,
                "description": "对象存储的 B 类操作（读取）次数。"
              },
              "estimatedUsd": {
                "type": "number",
                "description": "按公布单价估算的本月对象存储费用（美元），不含免费额度与其他服务。"
              },
              "budgetUsd": {
                "description": "月度预算（美元）；没有设置时为 null。",
                "type": [
                  "number",
                  "null"
                ]
              }
            },
            "required": [
              "month",
              "classAOperations",
              "classBOperations",
              "estimatedUsd",
              "budgetUsd"
            ],
            "additionalProperties": false,
            "description": "费用估算。"
          }
        },
        "required": [
          "generatedAt",
          "users",
          "repos",
          "storage",
          "uploads",
          "api",
          "jobs",
          "reports",
          "cost"
        ],
        "additionalProperties": false,
        "description": "运行指标"
      },
      "PublishRequest": {
        "type": "object",
        "properties": {
          "expectedLatestReleaseId": {
            "description": "可选的并发保护：客户端认为的当前最新版本。与服务端不一致时返回 409，防止基于过期状态的发布覆盖更新的发布。尚无已发布版本时传 null。",
            "anyOf": [
              {
                "type": "string",
                "format": "uuid"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "additionalProperties": false,
        "description": "发布草稿"
      },
      "Quota": {
        "type": "object",
        "properties": {
          "storageLimitBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "账号的存储上限。"
          },
          "usedBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "已通过校验并被引用的文件占用。"
          },
          "reservedBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "进行中的上传预留的额度。"
          },
          "remainingBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "还可以使用的额度：上限减去已用和预留。"
          },
          "maxFileBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "单个文件的上限。"
          },
          "maxReleaseBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "单个版本的上限。"
          },
          "maxConcurrentUploads": {
            "type": "integer",
            "minimum": 0,
            "description": "同时进行的上传任务数上限。"
          },
          "activeUploads": {
            "type": "integer",
            "minimum": 0,
            "description": "当前进行中的上传任务数。"
          }
        },
        "required": [
          "storageLimitBytes",
          "usedBytes",
          "reservedBytes",
          "remainingBytes",
          "maxFileBytes",
          "maxReleaseBytes",
          "maxConcurrentUploads",
          "activeUploads"
        ],
        "additionalProperties": false,
        "description": "账号的配额与用量；容量的单位都是字节"
      },
      "ReasonRequest": {
        "type": "object",
        "properties": {
          "reason": {
            "type": "string",
            "minLength": 3,
            "maxLength": 2000,
            "description": "理由，记入审计记录。"
          }
        },
        "required": [
          "reason"
        ],
        "additionalProperties": false,
        "description": "需要写明理由的管理操作"
      },
      "ReleaseDetail": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "版本 ID。"
          },
          "repoId": {
            "type": "string",
            "format": "uuid",
            "description": "所属仓库的 ID。"
          },
          "version": {
            "description": "版本号；草稿可以暂时没有（null）。",
            "type": [
              "string",
              "null"
            ]
          },
          "state": {
            "description": "版本状态。",
            "$ref": "#/components/schemas/ReleaseState"
          },
          "license": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/LicenseId"
              },
              {
                "type": "null"
              }
            ],
            "description": "许可证；草稿还没有选择时为 null。"
          },
          "totalSizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "文件总大小（字节）。"
          },
          "fileCount": {
            "type": "integer",
            "minimum": 0,
            "description": "文件数。"
          },
          "isLatest": {
            "type": "boolean",
            "description": "是否是仓库的最新版本。"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "创建时间。"
          },
          "updatedAt": {
            "type": "string",
            "format": "date-time",
            "description": "最近修改时间。"
          },
          "publishedAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ],
            "description": "发布时间；草稿为 null。"
          },
          "revision": {
            "type": "integer",
            "description": "版本戳：修改草稿时放进 If-Match。"
          },
          "repo": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "format": "uuid",
                "description": "仓库 ID。"
              },
              "owner": {
                "description": "发布者。",
                "$ref": "#/components/schemas/UserRef"
              },
              "name": {
                "type": "string",
                "description": "展示用的仓库名。"
              },
              "slug": {
                "type": "string",
                "description": "网址里使用的规范名。"
              },
              "summary": {
                "type": "string",
                "description": "一句话用途。"
              },
              "task": {
                "description": "任务标签。",
                "$ref": "#/components/schemas/TaskId"
              },
              "state": {
                "description": "仓库状态。",
                "$ref": "#/components/schemas/RepoState"
              }
            },
            "required": [
              "id",
              "owner",
              "name",
              "slug",
              "summary",
              "task",
              "state"
            ],
            "additionalProperties": false,
            "description": "所属仓库。"
          },
          "licenseName": {
            "description": "许可证的名称：列表里的许可证给出标准名称，「其他许可证」给出发布者填写的名称；还没有选择时为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "licenseUrl": {
            "description": "许可证全文的链接；没有时为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "card": {
            "description": "模型卡。",
            "$ref": "#/components/schemas/ModelCard"
          },
          "files": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/ReleaseFile"
            },
            "description": "文件及其检查状态。"
          },
          "manifest": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/Manifest"
              },
              {
                "type": "null"
              }
            ],
            "description": "已发布版本的固定清单；草稿为 null。"
          },
          "permalink": {
            "description": "已发布版本的永久链接（指向网页的版本页）；草稿为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "removal": {
            "anyOf": [
              {
                "type": "object",
                "properties": {
                  "by": {
                    "type": "string",
                    "enum": [
                      "owner",
                      "admin"
                    ],
                    "description": "由谁执行：owner 发布者撤下；admin 管理员下架。"
                  },
                  "at": {
                    "type": "string",
                    "format": "date-time",
                    "description": "时间。"
                  },
                  "reason": {
                    "description": "理由；没有填写时为 null。",
                    "type": [
                      "string",
                      "null"
                    ]
                  }
                },
                "required": [
                  "by",
                  "at",
                  "reason"
                ],
                "additionalProperties": false
              },
              {
                "type": "null"
              }
            ],
            "description": "版本被撤下或下架时的记录；只对本人和管理员返回（其他人请求时会收到 410），否则为 null。"
          },
          "viewer": {
            "type": "object",
            "properties": {
              "canEdit": {
                "type": "boolean",
                "description": "是否可以修改：发布者本人，版本还是草稿，并且仓库没有被下架。"
              }
            },
            "required": [
              "canEdit"
            ],
            "additionalProperties": false,
            "description": "当前访问者与这个版本的关系。"
          }
        },
        "required": [
          "id",
          "repoId",
          "version",
          "state",
          "license",
          "totalSizeBytes",
          "fileCount",
          "isLatest",
          "createdAt",
          "updatedAt",
          "publishedAt",
          "revision",
          "repo",
          "licenseName",
          "licenseUrl",
          "card",
          "files",
          "manifest",
          "permalink",
          "removal",
          "viewer"
        ],
        "additionalProperties": false,
        "description": "版本详情：摘要加上模型卡、文件和清单"
      },
      "ReleaseFile": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "文件 ID。"
          },
          "path": {
            "type": "string",
            "description": "仓库内的规范路径。"
          },
          "sizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "文件大小（字节）。"
          },
          "sha256": {
            "anyOf": [
              {
                "type": "string",
                "pattern": "^[0-9a-f]{64}$"
              },
              {
                "type": "null"
              }
            ],
            "description": "服务端独立计算的 SHA-256（小写十六进制）；校验完成前为 null。"
          },
          "format": {
            "description": "文件格式。",
            "$ref": "#/components/schemas/FileFormat"
          },
          "state": {
            "description": "检查状态。",
            "$ref": "#/components/schemas/FileState"
          },
          "moderation": {
            "description": "审核状态。",
            "$ref": "#/components/schemas/ModerationState"
          },
          "failure": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/FileFailure"
              },
              {
                "type": "null"
              }
            ],
            "description": "没有通过校验的原因；没有失败时为 null。"
          },
          "upload": {
            "anyOf": [
              {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "format": "uuid",
                    "description": "上传会话 ID。"
                  },
                  "status": {
                    "description": "会话状态。",
                    "$ref": "#/components/schemas/UploadStatus"
                  },
                  "expiresAt": {
                    "type": "string",
                    "format": "date-time",
                    "description": "会话期限。"
                  }
                },
                "required": [
                  "id",
                  "status",
                  "expiresAt"
                ],
                "additionalProperties": false
              },
              {
                "type": "null"
              }
            ],
            "description": "进行中的上传会话；只对本人返回，其余情况为 null。"
          },
          "details": {
            "anyOf": [
              {
                "type": "object",
                "propertyNames": {
                  "type": "string"
                },
                "additionalProperties": {}
              },
              {
                "type": "null"
              }
            ],
            "description": "格式检查得到的摘要信息，例如 GGUF 的架构与量化方式；没有时为 null。"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "加入这个版本的时间。"
          }
        },
        "required": [
          "id",
          "path",
          "sizeBytes",
          "sha256",
          "format",
          "state",
          "moderation",
          "failure",
          "upload",
          "details",
          "createdAt"
        ],
        "additionalProperties": false,
        "description": "版本里的一个文件及其检查状态"
      },
      "ReleasePage": {
        "type": "object",
        "properties": {
          "items": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/ReleaseSummary"
            },
            "description": "这一页的内容。"
          },
          "nextCursor": {
            "description": "下一页的游标；没有更多时为 null。",
            "type": [
              "string",
              "null"
            ]
          }
        },
        "required": [
          "items",
          "nextCursor"
        ],
        "additionalProperties": false,
        "description": "一页版本"
      },
      "ReleaseState": {
        "type": "string",
        "enum": [
          "draft",
          "published",
          "removed",
          "taken_down"
        ],
        "description": "版本状态：draft 草稿，只有本人可见；published 已发布；removed 已被发布者撤下；taken_down 已被管理员下架。"
      },
      "ReleaseSummary": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "版本 ID。"
          },
          "repoId": {
            "type": "string",
            "format": "uuid",
            "description": "所属仓库的 ID。"
          },
          "version": {
            "description": "版本号；草稿可以暂时没有（null）。",
            "type": [
              "string",
              "null"
            ]
          },
          "state": {
            "description": "版本状态。",
            "$ref": "#/components/schemas/ReleaseState"
          },
          "license": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/LicenseId"
              },
              {
                "type": "null"
              }
            ],
            "description": "许可证；草稿还没有选择时为 null。"
          },
          "totalSizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "文件总大小（字节）。"
          },
          "fileCount": {
            "type": "integer",
            "minimum": 0,
            "description": "文件数。"
          },
          "isLatest": {
            "type": "boolean",
            "description": "是否是仓库的最新版本。"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "创建时间。"
          },
          "updatedAt": {
            "type": "string",
            "format": "date-time",
            "description": "最近修改时间。"
          },
          "publishedAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ],
            "description": "发布时间；草稿为 null。"
          }
        },
        "required": [
          "id",
          "repoId",
          "version",
          "state",
          "license",
          "totalSizeBytes",
          "fileCount",
          "isLatest",
          "createdAt",
          "updatedAt",
          "publishedAt"
        ],
        "additionalProperties": false,
        "description": "版本摘要：列表里的一项"
      },
      "RepoDetail": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "仓库 ID。"
          },
          "owner": {
            "description": "发布者。",
            "$ref": "#/components/schemas/UserRef"
          },
          "name": {
            "type": "string",
            "description": "展示用的仓库名，保留大小写。"
          },
          "slug": {
            "type": "string",
            "description": "网址里使用的规范名，小写。"
          },
          "summary": {
            "type": "string",
            "description": "一句话用途。"
          },
          "task": {
            "description": "任务标签。",
            "$ref": "#/components/schemas/TaskId"
          },
          "visibility": {
            "type": "string",
            "enum": [
              "public"
            ],
            "description": "可见范围；目前只有 public。"
          },
          "state": {
            "description": "仓库状态。",
            "$ref": "#/components/schemas/RepoState"
          },
          "published": {
            "type": "boolean",
            "description": "是否已有公开版本；没有时只有本人可见（私有草稿）。"
          },
          "license": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/LicenseId"
              },
              {
                "type": "null"
              }
            ],
            "description": "最新版本的许可证；尚未发布时为 null。"
          },
          "formats": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/WeightFormat"
            },
            "description": "最新版本包含的权重格式。"
          },
          "totalSizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "最新版本的总大小（字节）。"
          },
          "starCount": {
            "type": "integer",
            "minimum": 0,
            "description": "星标数。"
          },
          "downloadCount": {
            "type": "integer",
            "minimum": 0,
            "description": "下载次数。口径：成功签发的独立下载会话数。"
          },
          "latestVersion": {
            "description": "最新版本的版本号；尚未发布时为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "latestReleaseId": {
            "anyOf": [
              {
                "type": "string",
                "format": "uuid"
              },
              {
                "type": "null"
              }
            ],
            "description": "最新版本的 ID；尚未发布时为 null。"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "创建时间。"
          },
          "updatedAt": {
            "type": "string",
            "format": "date-time",
            "description": "最近一次发布的时间；尚未发布时为创建时间。"
          },
          "revision": {
            "type": "integer",
            "description": "版本戳：修改仓库时放进 If-Match。"
          },
          "draftReleaseId": {
            "anyOf": [
              {
                "type": "string",
                "format": "uuid"
              },
              {
                "type": "null"
              }
            ],
            "description": "进行中的草稿的 ID；只对本人和管理员返回，没有草稿或无权查看时为 null。"
          },
          "moderation": {
            "anyOf": [
              {
                "type": "object",
                "properties": {
                  "takenDownAt": {
                    "type": "string",
                    "format": "date-time",
                    "description": "下架时间。"
                  },
                  "reason": {
                    "type": "string",
                    "description": "处置理由。"
                  }
                },
                "required": [
                  "takenDownAt",
                  "reason"
                ],
                "additionalProperties": false
              },
              {
                "type": "null"
              }
            ],
            "description": "仓库被下架时的处置记录；只对本人和管理员返回（其他人请求已下架的仓库会收到 410），未下架时为 null。"
          },
          "viewer": {
            "type": "object",
            "properties": {
              "starred": {
                "type": "boolean",
                "description": "是否已点星；未登录为 false。"
              },
              "isOwner": {
                "type": "boolean",
                "description": "是否是发布者本人。"
              },
              "canEdit": {
                "type": "boolean",
                "description": "是否可以修改：发布者本人，并且仓库没有被下架。"
              }
            },
            "required": [
              "starred",
              "isOwner",
              "canEdit"
            ],
            "additionalProperties": false,
            "description": "当前访问者与这个仓库的关系。"
          }
        },
        "required": [
          "id",
          "owner",
          "name",
          "slug",
          "summary",
          "task",
          "visibility",
          "state",
          "published",
          "license",
          "formats",
          "totalSizeBytes",
          "starCount",
          "downloadCount",
          "latestVersion",
          "latestReleaseId",
          "createdAt",
          "updatedAt",
          "revision",
          "draftReleaseId",
          "moderation",
          "viewer"
        ],
        "additionalProperties": false,
        "description": "仓库详情：摘要加上只在详情里给出的内容"
      },
      "RepoPage": {
        "type": "object",
        "properties": {
          "items": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/RepoSummary"
            },
            "description": "这一页的内容。"
          },
          "nextCursor": {
            "description": "下一页的游标；没有更多时为 null。",
            "type": [
              "string",
              "null"
            ]
          }
        },
        "required": [
          "items",
          "nextCursor"
        ],
        "additionalProperties": false,
        "description": "一页仓库"
      },
      "RepoState": {
        "type": "string",
        "enum": [
          "active",
          "taken_down",
          "deleted"
        ],
        "description": "仓库状态：active 正常；taken_down 已被管理员下架；deleted 已被发布者删除。"
      },
      "RepoSummary": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "仓库 ID。"
          },
          "owner": {
            "description": "发布者。",
            "$ref": "#/components/schemas/UserRef"
          },
          "name": {
            "type": "string",
            "description": "展示用的仓库名，保留大小写。"
          },
          "slug": {
            "type": "string",
            "description": "网址里使用的规范名，小写。"
          },
          "summary": {
            "type": "string",
            "description": "一句话用途。"
          },
          "task": {
            "description": "任务标签。",
            "$ref": "#/components/schemas/TaskId"
          },
          "visibility": {
            "type": "string",
            "enum": [
              "public"
            ],
            "description": "可见范围；目前只有 public。"
          },
          "state": {
            "description": "仓库状态。",
            "$ref": "#/components/schemas/RepoState"
          },
          "published": {
            "type": "boolean",
            "description": "是否已有公开版本；没有时只有本人可见（私有草稿）。"
          },
          "license": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/LicenseId"
              },
              {
                "type": "null"
              }
            ],
            "description": "最新版本的许可证；尚未发布时为 null。"
          },
          "formats": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/WeightFormat"
            },
            "description": "最新版本包含的权重格式。"
          },
          "totalSizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "最新版本的总大小（字节）。"
          },
          "starCount": {
            "type": "integer",
            "minimum": 0,
            "description": "星标数。"
          },
          "downloadCount": {
            "type": "integer",
            "minimum": 0,
            "description": "下载次数。口径：成功签发的独立下载会话数。"
          },
          "latestVersion": {
            "description": "最新版本的版本号；尚未发布时为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "latestReleaseId": {
            "anyOf": [
              {
                "type": "string",
                "format": "uuid"
              },
              {
                "type": "null"
              }
            ],
            "description": "最新版本的 ID；尚未发布时为 null。"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "创建时间。"
          },
          "updatedAt": {
            "type": "string",
            "format": "date-time",
            "description": "最近一次发布的时间；尚未发布时为创建时间。"
          }
        },
        "required": [
          "id",
          "owner",
          "name",
          "slug",
          "summary",
          "task",
          "visibility",
          "state",
          "published",
          "license",
          "formats",
          "totalSizeBytes",
          "starCount",
          "downloadCount",
          "latestVersion",
          "latestReleaseId",
          "createdAt",
          "updatedAt"
        ],
        "additionalProperties": false,
        "description": "仓库摘要：列表里的一项"
      },
      "ReportAction": {
        "type": "string",
        "enum": [
          "dismiss",
          "takedown_repo",
          "takedown_release",
          "freeze_owner"
        ],
        "description": "处置动作：dismiss 不予处置；takedown_repo 下架整个仓库；takedown_release 下架这个版本；freeze_owner 冻结发布者。"
      },
      "ReportCategory": {
        "type": "string",
        "enum": [
          "copyright",
          "license",
          "malware",
          "illegal",
          "privacy",
          "spam",
          "other"
        ],
        "description": "举报类别：copyright 侵犯版权或其他权利；license 许可证问题；malware 恶意或可疑文件；illegal 违法内容；privacy 泄露隐私；spam 垃圾或误导信息；other 其他。"
      },
      "ReportDecisionRequest": {
        "type": "object",
        "properties": {
          "action": {
            "description": "处置动作。",
            "$ref": "#/components/schemas/ReportAction"
          },
          "reason": {
            "type": "string",
            "minLength": 3,
            "maxLength": 2000,
            "description": "处置理由：记入审计记录，举报人凭查询凭证可以看到。"
          },
          "purge": {
            "description": "加急处置：跳过回收期，立即清除对象。清除后不能恢复。",
            "type": "boolean"
          }
        },
        "required": [
          "action",
          "reason"
        ],
        "additionalProperties": false,
        "description": "处理一条举报"
      },
      "ReportReceipt": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "举报编号。"
          },
          "status": {
            "description": "处理状态。",
            "$ref": "#/components/schemas/ReportStatusValue"
          },
          "trackingCode": {
            "type": "string",
            "description": "查询处理进度的凭证，只在提交时返回一次。"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "提交时间。"
          }
        },
        "required": [
          "id",
          "status",
          "trackingCode",
          "createdAt"
        ],
        "additionalProperties": false,
        "description": "举报回执"
      },
      "ReportStatus": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "举报编号。"
          },
          "status": {
            "description": "处理状态。",
            "$ref": "#/components/schemas/ReportStatusValue"
          },
          "category": {
            "description": "类别。",
            "$ref": "#/components/schemas/ReportCategory"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "提交时间。"
          },
          "decidedAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ],
            "description": "处理时间；尚未处理时为 null。"
          },
          "action": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/ReportAction"
              },
              {
                "type": "null"
              }
            ],
            "description": "处置动作；尚未处理时为 null。"
          },
          "reason": {
            "description": "处置理由；尚未处理时为 null。",
            "type": [
              "string",
              "null"
            ]
          }
        },
        "required": [
          "id",
          "status",
          "category",
          "createdAt",
          "decidedAt",
          "action",
          "reason"
        ],
        "additionalProperties": false,
        "description": "举报的处理进度"
      },
      "ReportStatusValue": {
        "type": "string",
        "enum": [
          "open",
          "actioned",
          "dismissed"
        ],
        "description": "举报的处理状态：open 处理中；actioned 已处置；dismissed 不予处置。"
      },
      "SessionInfo": {
        "type": "object",
        "properties": {
          "state": {
            "type": "string",
            "enum": [
              "anonymous",
              "signup_pending",
              "authenticated"
            ],
            "description": "会话状态：anonymous 未登录；signup_pending 已通过登录方验证，还没有选定用户名；authenticated 已登录。"
          },
          "user": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/Me"
              },
              {
                "type": "null"
              }
            ],
            "description": "已登录时是本人资料，否则为 null。"
          },
          "signup": {
            "anyOf": [
              {
                "type": "object",
                "properties": {
                  "provider": {
                    "type": "string",
                    "description": "登录方的标识，例如 github。"
                  },
                  "suggestedHandle": {
                    "type": "string",
                    "description": "建议的用户名；推不出合适的名字时为空串。"
                  },
                  "displayName": {
                    "type": "string",
                    "description": "登录方提供的显示名称。"
                  }
                },
                "required": [
                  "provider",
                  "suggestedHandle",
                  "displayName"
                ],
                "additionalProperties": false
              },
              {
                "type": "null"
              }
            ],
            "description": "首次登录、尚未选定用户名时给出建议值；其他状态为 null。"
          }
        },
        "required": [
          "state",
          "user",
          "signup"
        ],
        "additionalProperties": false,
        "description": "当前会话"
      },
      "SignPartsRequest": {
        "type": "object",
        "properties": {
          "partNumbers": {
            "minItems": 1,
            "maxItems": 32,
            "type": "array",
            "items": {
              "type": "integer",
              "minimum": 1,
              "maximum": 10000
            },
            "description": "要签发上传地址的片号。"
          }
        },
        "required": [
          "partNumbers"
        ],
        "additionalProperties": false,
        "description": "为若干分片申请上传地址"
      },
      "SignPartsResponse": {
        "type": "object",
        "properties": {
          "parts": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/SignedPart"
            },
            "description": "各片的上传地址。"
          }
        },
        "required": [
          "parts"
        ],
        "additionalProperties": false,
        "description": "分片的上传地址"
      },
      "SignedPart": {
        "type": "object",
        "properties": {
          "partNumber": {
            "type": "integer",
            "minimum": 1,
            "description": "片号。"
          },
          "url": {
            "type": "string",
            "description": "短时有效，只能向这个对象、这次会话的这一片写入。请求时不要附带 Cookie。"
          },
          "method": {
            "type": "string",
            "const": "PUT",
            "description": "请求方法。"
          },
          "sizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "这一片必须恰好是这么多字节；长度已绑定在签名里。"
          },
          "expiresAt": {
            "type": "string",
            "format": "date-time",
            "description": "地址的过期时间。"
          }
        },
        "required": [
          "partNumber",
          "url",
          "method",
          "sizeBytes",
          "expiresAt"
        ],
        "additionalProperties": false,
        "description": "一个分片的上传地址"
      },
      "SignupRequest": {
        "type": "object",
        "properties": {
          "handle": {
            "type": "string",
            "minLength": 1,
            "maxLength": 39,
            "description": "用户名：小写字母、数字和连字符，不能以连字符开头或结尾，连字符不能连续。选定后不能修改。"
          },
          "displayName": {
            "description": "显示名称；不填则用登录方提供的名称。",
            "type": "string",
            "maxLength": 80
          },
          "acceptTerms": {
            "type": "boolean",
            "const": true,
            "description": "必须为 true：同意当前版本的服务条款与隐私说明。"
          }
        },
        "required": [
          "handle",
          "acceptTerms"
        ],
        "additionalProperties": false,
        "description": "完成注册"
      },
      "StarState": {
        "type": "object",
        "properties": {
          "starred": {
            "type": "boolean",
            "description": "当前用户是否已点星。"
          },
          "starCount": {
            "type": "integer",
            "minimum": 0,
            "description": "仓库的星标总数。"
          }
        },
        "required": [
          "starred",
          "starCount"
        ],
        "additionalProperties": false,
        "description": "当前用户对仓库的星标状态与仓库星标总数"
      },
      "TaskId": {
        "type": "string",
        "enum": [
          "text-generation",
          "chat",
          "text-classification",
          "information-extraction",
          "summarization",
          "translation",
          "embedding",
          "reranking",
          "code",
          "speech-recognition",
          "text-to-speech",
          "image-classification",
          "object-detection",
          "image-segmentation",
          "ocr",
          "vision-language",
          "time-series",
          "other"
        ],
        "description": "小模型任务标签"
      },
      "UpdateProfileRequest": {
        "type": "object",
        "properties": {
          "displayName": {
            "description": "新的显示名称。",
            "type": "string",
            "maxLength": 80
          },
          "bio": {
            "description": "新的个人简介。",
            "type": "string",
            "maxLength": 500
          }
        },
        "additionalProperties": false,
        "description": "修改个人资料；只带上要修改的字段"
      },
      "UpdateQuotaRequest": {
        "type": "object",
        "properties": {
          "storageLimitBytes": {
            "description": "新的存储上限（字节）。",
            "type": "integer",
            "minimum": 0
          },
          "maxFileBytes": {
            "description": "新的单文件上限（字节）。",
            "type": "integer",
            "minimum": 0
          },
          "maxReleaseBytes": {
            "description": "新的单版本上限（字节）。",
            "type": "integer",
            "minimum": 0
          },
          "maxConcurrentUploads": {
            "description": "新的并发上传数上限。",
            "type": "integer",
            "minimum": 0,
            "maximum": 64
          },
          "reason": {
            "type": "string",
            "minLength": 3,
            "maxLength": 2000,
            "description": "调整理由，记入审计记录。"
          }
        },
        "required": [
          "reason"
        ],
        "additionalProperties": false,
        "description": "调整一个用户的配额；只带上要修改的项"
      },
      "UpdateReleaseRequest": {
        "type": "object",
        "properties": {
          "version": {
            "description": "版本号：字母、数字、点、下划线和连字符，首尾必须是字母或数字；传 null 清空。",
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 64
              },
              {
                "type": "null"
              }
            ]
          },
          "license": {
            "description": "许可证；传 null 清空。",
            "anyOf": [
              {
                "$ref": "#/components/schemas/LicenseId"
              },
              {
                "type": "null"
              }
            ]
          },
          "licenseName": {
            "description": "许可证名称；选择「其他许可证」时必填。",
            "anyOf": [
              {
                "type": "string",
                "maxLength": 200
              },
              {
                "type": "null"
              }
            ]
          },
          "licenseUrl": {
            "description": "许可证全文的链接，以 http:// 或 https:// 开头。",
            "anyOf": [
              {
                "type": "string",
                "maxLength": 500
              },
              {
                "type": "null"
              }
            ]
          },
          "card": {
            "description": "模型卡；带上时整份替换。",
            "$ref": "#/components/schemas/ModelCard"
          }
        },
        "additionalProperties": false,
        "description": "修改草稿；只带上要修改的字段"
      },
      "UpdateRepoRequest": {
        "type": "object",
        "properties": {
          "summary": {
            "description": "新的一句话用途。",
            "type": "string",
            "maxLength": 200
          },
          "task": {
            "description": "新的任务标签。",
            "$ref": "#/components/schemas/TaskId"
          }
        },
        "additionalProperties": false,
        "description": "修改仓库；只带上要修改的字段"
      },
      "UploadSession": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "上传会话 ID。"
          },
          "releaseId": {
            "type": "string",
            "format": "uuid",
            "description": "所属草稿的 ID。"
          },
          "fileId": {
            "type": "string",
            "format": "uuid",
            "description": "对应的文件 ID。"
          },
          "path": {
            "type": "string",
            "description": "文件在仓库内的规范路径。"
          },
          "sizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "文件大小（字节）。"
          },
          "partSizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "固定分片大小（字节）；末片可以更小。"
          },
          "partCount": {
            "type": "integer",
            "minimum": 1,
            "description": "分片总数。"
          },
          "status": {
            "description": "会话状态。",
            "$ref": "#/components/schemas/UploadStatus"
          },
          "expiresAt": {
            "type": "string",
            "format": "date-time",
            "description": "会话期限。继续签发分片会顺延，超过期限后由后台中止并释放配额。"
          },
          "declaredSha256": {
            "anyOf": [
              {
                "type": "string",
                "pattern": "^[0-9a-f]{64}$"
              },
              {
                "type": "null"
              }
            ],
            "description": "创建会话时声明的整文件 SHA-256（没有声明时为 null）。续传时客户端用它确认重新选择的是同一个文件，不必等到合并后才发现内容不同。"
          },
          "uploadedParts": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/UploadedPart"
            },
            "description": "对象存储上已经存在的分片（以存储侧为准）；只在上传中返回。"
          },
          "nextPartsCursor": {
            "description": "已传分片一页放不下时的下一页游标；没有更多时为 null。",
            "type": [
              "string",
              "null"
            ]
          },
          "failure": {
            "anyOf": [
              {
                "$ref": "#/components/schemas/FileFailure"
              },
              {
                "type": "null"
              }
            ],
            "description": "失败的原因；没有失败时为 null。"
          }
        },
        "required": [
          "id",
          "releaseId",
          "fileId",
          "path",
          "sizeBytes",
          "partSizeBytes",
          "partCount",
          "status",
          "expiresAt",
          "declaredSha256",
          "uploadedParts",
          "nextPartsCursor",
          "failure"
        ],
        "additionalProperties": false,
        "description": "一个文件的上传会话"
      },
      "UploadStatus": {
        "type": "string",
        "enum": [
          "uploading",
          "completing",
          "verifying",
          "verified",
          "failed",
          "aborted",
          "expired"
        ],
        "description": "上传会话的状态：uploading 正在传分片；completing 正在合并分片；verifying 等待或正在校验；verified 校验通过；failed 校验未通过；aborted 已中止；expired 超过期限被清理。"
      },
      "UploadedPart": {
        "type": "object",
        "properties": {
          "partNumber": {
            "type": "integer",
            "minimum": 1,
            "description": "片号，从 1 开始。"
          },
          "etag": {
            "type": "string",
            "description": "对象存储为这一片返回的 ETag。"
          },
          "sizeBytes": {
            "type": "integer",
            "minimum": 0,
            "description": "这一片的字节数。"
          }
        },
        "required": [
          "partNumber",
          "etag",
          "sizeBytes"
        ],
        "additionalProperties": false,
        "description": "对象存储上已经存在的一个分片"
      },
      "UserProfile": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "用户 ID。"
          },
          "handle": {
            "type": "string",
            "description": "用户名。"
          },
          "displayName": {
            "type": "string",
            "description": "显示名称。"
          },
          "bio": {
            "type": "string",
            "description": "个人简介。"
          },
          "createdAt": {
            "type": "string",
            "format": "date-time",
            "description": "注册时间。"
          },
          "publicRepoCount": {
            "type": "integer",
            "minimum": 0,
            "description": "已有公开版本的仓库数。"
          }
        },
        "required": [
          "id",
          "handle",
          "displayName",
          "bio",
          "createdAt",
          "publicRepoCount"
        ],
        "additionalProperties": false,
        "description": "公开的个人主页信息"
      },
      "UserRef": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
            "description": "用户 ID。"
          },
          "handle": {
            "type": "string",
            "description": "用户名：网址里使用，只有小写字母、数字和连字符。"
          },
          "displayName": {
            "type": "string",
            "description": "显示名称。"
          }
        },
        "required": [
          "id",
          "handle",
          "displayName"
        ],
        "additionalProperties": false,
        "description": "对一个用户的引用"
      },
      "UserRole": {
        "type": "string",
        "enum": [
          "user",
          "admin"
        ],
        "description": "角色：user 普通用户；admin 管理员。"
      },
      "WeightFormat": {
        "type": "string",
        "enum": [
          "gguf",
          "safetensors",
          "onnx",
          "tflite"
        ],
        "description": "权重格式"
      }
    },
    "securitySchemes": {
      "sessionCookie": {
        "type": "apiKey",
        "in": "cookie",
        "name": "__Host-damox_session",
        "description": "登录后由服务端设置的会话 Cookie（Secure、HttpOnly、SameSite=Lax）。"
      }
    },
    "parameters": {
      "IdempotencyKey": {
        "name": "Idempotency-Key",
        "in": "header",
        "required": false,
        "description": "客户端生成的唯一键（建议 UUID）。相同的键重试得到相同的结果；同一个键配不同的请求内容返回 422。",
        "schema": {
          "type": "string",
          "minLength": 8,
          "maxLength": 128
        }
      },
      "IfMatch": {
        "name": "If-Match",
        "in": "header",
        "required": true,
        "description": "资源当前的版本戳（响应里的 revision）。与服务端不一致返回 409。",
        "schema": {
          "type": "string",
          "maxLength": 32
        }
      }
    },
    "headers": {
      "RequestId": {
        "description": "本次请求的唯一标识，排查问题时提供。",
        "schema": {
          "type": "string"
        }
      }
    }
  }
};
