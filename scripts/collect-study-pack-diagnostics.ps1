param([string]$Container='recordit-teaching-preview',[string]$Since='30m',[string]$Output)
$ErrorActionPreference='Stop'
$records=@(& podman logs --since $Since $Container 2>$null | ForEach-Object {
  if($_ -match '^\{'){
    try {
      $entry=$_ | ConvertFrom-Json
      if($entry.type -eq 'study_pack'){
        # Explicit projection: exclude startup admin tokens and arbitrary provider output.
        $entry | Select-Object type,requestId,model,sourceLanguage,studyPackLanguage,normalizationCount,characters,segments,chunkIndex,chunkCount,stage,elapsedMs,httpStatus,headersMs,bodyMs,inputTokens,outputTokens,reasoningTokens,answerTokens,reasoningEffort,finishReason,ok,attempt,code,maxTokens,jsonMode,responseCharacters
      }
    } catch { }
  }
})
if($LASTEXITCODE -ne 0){throw 'Could not read generation diagnostics.'}
if($Output){ConvertTo-Json -InputObject $records -Depth 4 | Set-Content -LiteralPath $Output -Encoding utf8}
$records | Format-Table requestId,stage,elapsedMs,httpStatus,inputTokens,outputTokens,finishReason,code -AutoSize
if($records.Count -eq 0){Write-Host 'No instrumented generation requests in this time range. This does not prove inference succeeded.'}
