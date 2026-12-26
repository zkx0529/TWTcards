// 生成启动脚本：统一为 CRLF + 纯 ASCII。
//
// 背景（#5 乱码 bug）：cmd.exe 按系统 ANSI 代码页（中文 Windows 为 GBK）读取 .bat，
// 而原文件是 UTF-8 编码 + LF 换行。中文注释被按 GBK 解码后产生乱码字节，
// 其中某些字节序列被 cmd 当成命令分隔符，导致 rem 注释行被当作命令执行，
// 报出「'xxx' 不是内部或外部命令」。截图里的乱码即由此而来。
//
// 解决办法：bat 内只用 ASCII（英文说明），并使用 CRLF 换行。
// 中文说明保留在 README 中。
import fs from 'node:fs';

const lines = [
  '@echo off',
  'rem ============================================================',
  'rem  TWTcards one-click launcher',
  'rem  Keep this file ASCII-only with CRLF line endings.',
  'rem  Chinese text in a .bat file is decoded with the system ANSI',
  'rem  code page (GBK on zh-CN Windows). UTF-8 bytes become garbage,',
  'rem  and the broken bytes can make a rem comment run as a command.',
  'rem ============================================================',
  'cd /d "%~dp0"',
  'echo ============================================',
  'echo  TWTcards one-click launcher',
  'echo   Storefront : http://127.0.0.1:28887/',
  'echo   Admin      : http://127.0.0.1:28888/',
  'echo   Database   : http://127.0.0.1:8787/health',
  'echo   LAN access : LAN devices can use http://^<this PC\'s IP^>:28887/',
  'echo                (run "ipconfig" to find the IPv4 address)',
  'echo ============================================',
  'echo.',
  'echo   Admin account    : admin (initial password printed by the API server on first seed)',
  'echo.',
  'where node >nul 2>nul',
  'if errorlevel 1 (',
  '  echo [ERROR] Node.js not found in PATH. Install Node.js 22+ first.',
  '  pause',
  '  exit /b 1',
  ')',
  'if not exist "node_modules" (',
  '  echo Installing dependencies...',
  '  call npm install',
  ')',
  'start "TWTcards Database" cmd /k npm run api',
  'start "TWTcards Storefront" cmd /k npm run dev',
  'start "TWTcards Admin" cmd /k npm run dev:admin',
  'echo Waiting for the servers to come up...',
  'ping -n 8 127.0.0.1 >nul',
  'start "" http://127.0.0.1:28887/',
  'echo.',
  'echo Three services are running in three new windows:',
  'echo   - Database service (SQLite) on 8787',
  'echo   - Storefront (customer site) on 28887',
  'echo   - Admin console on 28888',
  'echo.',
  'echo Card recognition uses cloud providers configured in the admin console.',
  'echo.',
  'echo Business data is stored in api-server\\data\\twtcards.db',
  'echo Close the server windows to stop the services.',
  'pause',
  '',
];

const target = new URL('../启动本地服务.bat', import.meta.url);
fs.writeFileSync(target, lines.join('\r\n'), 'ascii');
console.log('written bytes =', fs.statSync(target).size);