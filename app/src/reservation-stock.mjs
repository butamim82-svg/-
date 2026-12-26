// Reservations retain stock until delivery or an explicit cancellation, including
// after their deadline. They are commitments, not physical stock movements.
export const reservationOutputHeldSql = `COALESCE((SELECT SUM(rl.quantity_milli-rl.delivered_milli)
 FROM farm_reservation_lines rl JOIN farm_sale_reservations rs ON rs.id=rl.reservation_id
 WHERE rs.state='active' AND rl.conversion_id=b.conversion_id AND rl.product_id=b.product_id),0)`;
export const reservationMilkHeldSql = `COALESCE((SELECT SUM(rl.quantity_milli-rl.delivered_milli)
 FROM farm_reservation_lines rl JOIN farm_sale_reservations rs ON rs.id=rl.reservation_id
 WHERE rs.state='active' AND rl.milking_id=m.id),0)`;
export const reservationAnimalHeldSql = `EXISTS(SELECT 1 FROM farm_reservation_lines rl
 JOIN farm_sale_reservations rs ON rs.id=rl.reservation_id
 WHERE rs.state='active' AND rl.animal_id=a.id AND rl.delivered_milli<rl.quantity_milli)`;
