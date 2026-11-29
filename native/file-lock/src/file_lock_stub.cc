// 没有原生删除保护的平台加载空模块；TypeScript 包装层把缺少函数视为“无 guard”。
#include <node_api.h>

namespace {

napi_value init(napi_env env, napi_value exports) {
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
