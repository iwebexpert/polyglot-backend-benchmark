#!/bin/sh
# Memory metric diagnostic: the same image three times in a row (2 vCPUs, 1 vCPU, 2 vCPUs again),
# idle after one GET and one POST; prints the cgroup breakdown from the Docker API.
BODY='{"price":"500000","downPayment":"100000","termYears":30,"propertyType":"new_building","familyProgram":true}'
for b in python dotnet php go; do
  for step in a:2-3 b:2 c:2-3; do
    tag=${step%%:*}
    cpus=${step#*:}
    name="memdiag-$b-$tag"
    docker run -d --name "$name" --cpuset-cpus "$cpus" --memory 1g --memory-swap 1g -p 127.0.0.1:18999:8080 "mortgage-lab/$b:local" > /dev/null
    i=0
    until curl -sf -o /dev/null http://127.0.0.1:18999/api/programs; do i=$((i + 1)); [ $i -gt 400 ] && break; sleep 0.05; done
    curl -sf -o /dev/null -H 'Content-Type: application/json' -d "$BODY" http://127.0.0.1:18999/api/calculate
    sleep 1
    curl -s --unix-socket /var/run/docker.sock "http://localhost/containers/$name/stats?stream=false&one-shot=true" |
      node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const m=JSON.parse(s).memory_stats;const st=m.stats;const M=x=>(x/2**20).toFixed(1);console.log(process.argv[1].padEnd(8),process.argv[2],process.argv[3].padEnd(4),"metric",M(m.usage-st.inactive_file),"anon",M(st.anon),"file",M(st.file),"active_file",M(st.active_file),"inactive_file",M(st.inactive_file),"kernel",M(st.kernel??0))})' "$b" "$tag" "$cpus"
    docker rm -f "$name" > /dev/null
  done
done
