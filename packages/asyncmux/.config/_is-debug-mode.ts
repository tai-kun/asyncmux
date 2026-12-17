/**
 * デバッグモードで実行されているかどうかです。
 */
let isDebugMode = false;

for (const envName of ["DEBUG", "RUNNER_DEBUG", "ACTIONS_STEP_DEBUG", "ACTIONS_RUNNER_DEBUG"]) {
  const envValue = process.env[envName]?.toLocaleLowerCase();
  if (envValue === "" || envValue === "1" || envValue === "true") {
    isDebugMode = true;
  }

  if (isDebugMode) {
    break;
  }
}

export default isDebugMode;
