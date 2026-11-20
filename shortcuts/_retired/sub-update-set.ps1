# sub-update-set.ps1 — 读取新订阅链接 -> 校验 -> 经 SSH 标准输入交给服务器测试并更新
# 由 sub-update.bat 调用。退出码: 0 成功 | 2 输入有误 | 5 取消 | 其余为服务器端 sub-tool.py 的退出码
param(
  [string]$HostName, [string]$Port, [string]$User, [string]$Key, [string]$Py, [string]$Tool,
  [string]$Url = $null   # 仅供自动化测试；正常使用时留空，交互输入
)
[Console]::OutputEncoding = [Text.Encoding]::UTF8

if ($null -eq $Url) { $Url = Read-Host '新链接' }
$Url = if ($Url) { $Url.Trim() } else { '' }

if (-not $Url) { Write-Host '已取消。'; exit 5 }
if ($Url -notmatch '^https?://[^\s]+$') {
  Write-Host '[ERR] 链接必须以 http:// 或 https:// 开头，且不能含空格。' -ForegroundColor Red; exit 2
}
if ($Url -match '[''"`$]') {
  Write-Host '[ERR] 链接中含有不支持的字符（引号或 $）。' -ForegroundColor Red; exit 2
}

Write-Host ''
Write-Host '[INFO] 把新链接发送到服务器并测试，通过后才会替换云端链接...'
Write-Host ''
# 链接只走 stdin，不出现在任何命令行里
$Url | & ssh -i $Key -o BatchMode=yes -o StrictHostKeyChecking=no -o ConnectTimeout=15 -p $Port "$User@$HostName" "$Py $Tool set"
exit $LASTEXITCODE
