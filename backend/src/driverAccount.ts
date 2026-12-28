import type pg from "pg";

const invalid=(message:string,status=400)=>Object.assign(new Error(message),{status});
export async function account(pool:pg.Pool,id:string){
  const result=await pool.query(`SELECT d.id,d.name,d.contact,d.vehicle_type AS kind,d.vehicle_plate AS plate,
    d.vehicle_model AS model,d.paused,d.created_at AS joined,
    EXISTS(SELECT FROM assignments a WHERE a.driver_id=d.id AND a.status IN ('accepted','offered')) AS active,
    (SELECT count(*)::int FROM voice_notes WHERE driver_id=d.id) AS reports,
    (SELECT count(*)::int FROM assignments WHERE driver_id=d.id AND status='rejected') AS declined,
    (SELECT count(*)::int FROM assignments WHERE driver_id=d.id AND status='expired') AS missed,
    summary.*
    FROM drivers d CROSS JOIN LATERAL (
      SELECT count(*)::int AS deliveries,
        count(*) FILTER(WHERE updated_at<=deadline)::int AS punctual,
        count(*) FILTER(WHERE (updated_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date)::int AS today,
        coalesce(sum((shipment->>'fare')::numeric),0)::float AS fees
      FROM orders WHERE driver_id=d.id AND status='delivered'
    ) summary WHERE d.id=$1`,[id]);
  if(!result.rowCount)throw invalid("Choose a vehicle to get started.",409);
  return result.rows[0];
}

export async function history(pool:pg.Pool,id:string){
  const result=await pool.query(`SELECT id,code,title,pickup_label AS pickup,dropoff_label AS drop,
    updated_at AS at,deadline,delivery_plate AS plate,delivery_photo IS NOT NULL AS proof,
    (shipment->>'quantity')::int AS quantity,(shipment->>'fare')::float AS fare,shipment->>'payment' AS payment,
    ((shipment->>'unitPrice')::numeric*(shipment->>'quantity')::int+(shipment->>'fare')::numeric)::float AS total,
    'delivered' AS status FROM orders WHERE driver_id=$1 AND status='delivered'
    UNION ALL
    SELECT a.id,o.code,NULL,NULL,NULL,a.updated_at,NULL,NULL,false,NULL,NULL,NULL,NULL,a.status
    FROM assignments a JOIN orders o ON o.id=a.order_id WHERE a.driver_id=$1 AND a.status IN ('expired','rejected')
    ORDER BY at DESC,id`,[id]);
  return result.rows;
}

export async function saveAccount(pool:pg.Pool,id:string,input:Record<string,unknown>){
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const driver=await client.query("SELECT id FROM drivers WHERE id=$1 FOR UPDATE",[id]);
    if(!driver.rowCount)throw invalid("Select a vehicle first.");
    if(input.action==="profile"){
      const name=String(input.name??"").trim();
      const contact=String(input.contact??"").replace(/[ -]/g,"");
      if(name.length<2||name.length>60)throw invalid("Name must be 2–60 characters.");
      if(contact&&!/^(?:\+91)?[6-9]\d{9}$/.test(contact))throw invalid("Enter a valid Indian mobile number.");
      await client.query("UPDATE drivers SET name=$2,contact=$3 WHERE id=$1",[id,name,contact]);
    }else{
      const pending=await client.query("SELECT FROM assignments WHERE driver_id=$1 AND status IN ('offered','accepted')",[id]);
      if(pending.rowCount)throw invalid("Finish the current job or respond to the offer first.",409);
      if(input.action==="availability"&&typeof input.paused==="boolean"){
        await client.query("UPDATE drivers SET paused=$2 WHERE id=$1",[id,input.paused]);
      }else if(input.action==="vehicle"){
        const match=String(input.plate??"").toUpperCase().replace(/[ -]/g,"").match(/^([A-Z]{2})(\d{2})([A-Z]{1,3})(\d{4})$/);
        if(!match)throw invalid("Enter a registration like MH 12 AB 1234.");
        if(match[1]==="MH"&&match[2]==="12"&&match[3]==="FD"&&Number(match[4])>1000&&Number(match[4])<=1999&&Number(match[4])!==1000+Number(id.slice(4)))
          throw invalid("This registration is reserved for another fleet vehicle.",409);
        const model=String(input.model??"").trim();
        const kind=String(input.kind);
        if(!["Motorbike","Scooter","Cargo auto","Van","Mini truck"].includes(kind)||model.length>60)throw invalid("Check vehicle type and model.");
        await client.query("UPDATE drivers SET vehicle_type=$2,vehicle_model=$3,vehicle_plate=$4 WHERE id=$1",[id,kind,model,match.slice(1).join(" ")]);
      }else throw invalid("Unknown driver action.");
    }
    await client.query("COMMIT");
  }catch(e){
    await client.query("ROLLBACK");
    if((e as {code?:string}).code==="23505")throw invalid("This registration belongs to another vehicle.",409);
    throw e;
  }finally{client.release();}
  return account(pool,id);
}
